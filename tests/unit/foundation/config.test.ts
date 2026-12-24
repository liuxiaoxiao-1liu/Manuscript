import { describe, expect, it } from "vitest";
import { loadConfig } from "@server/config/index";

const DATABASE_URL = "postgres://manuscript:manuscript@localhost:5432/manuscript";
const SESSION_SECRET = "a".repeat(32);
const CURSOR_SECRET = "b".repeat(32);

type EnvInput = Record<string, string | undefined>;

// Next 的类型声明把 NODE_ENV 收窄为必填字面量，测试需要用任意字符串构造非法 env。
function validEnv(overrides: EnvInput = {}): NodeJS.ProcessEnv {
  const env: EnvInput = {
    DATABASE_URL,
    SESSION_SECRET,
    CURSOR_SECRET,
    ...overrides,
  };
  return env as NodeJS.ProcessEnv;
}

function errorOf(env: NodeJS.ProcessEnv): Error {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
    throw error;
  }
  throw new Error(`期望配置校验失败，实际通过：${JSON.stringify(env)}`);
}

function configError(overrides: EnvInput): Error {
  return errorOf(validEnv(overrides));
}

describe("合法 env 返回完整配置", () => {
  it("缺省项取文档约定的默认值", () => {
    const config = loadConfig(validEnv());

    expect(config).toEqual({
      NODE_ENV: "development",
      APP_URL: "http://localhost:3000",
      DATABASE_URL,
      SESSION_SECRET,
      CURSOR_SECRET,
      PORT: 3000,
      DB_POOL_MAX: 10,
      WORKER_DB_POOL_MAX: 4,
      WORKER_POLL_INTERVAL_MS: 1000,
      OUTBOX_BATCH_SIZE: 20,
      OUTBOX_MAX_ATTEMPTS: 5,
      TRUSTED_PROXY_HOPS: 1,
      RATE_LIMIT_MAX_KEYS: 10000,
      LOG_LEVEL: "info",
    });
  });

  it("数值型字段均由字符串转换为 number", () => {
    const config = loadConfig(validEnv());

    expect(typeof config.PORT).toBe("number");
    expect(typeof config.DB_POOL_MAX).toBe("number");
    expect(typeof config.WORKER_DB_POOL_MAX).toBe("number");
    expect(typeof config.WORKER_POLL_INTERVAL_MS).toBe("number");
    expect(typeof config.OUTBOX_BATCH_SIZE).toBe("number");
    expect(typeof config.OUTBOX_MAX_ATTEMPTS).toBe("number");
  });

  it("显式值覆盖默认值", () => {
    const config = loadConfig(
      validEnv({
        NODE_ENV: "production",
        APP_URL: "https://manuscript.example.com",
        PORT: "65535",
        DB_POOL_MAX: "50",
        WORKER_DB_POOL_MAX: "50",
        WORKER_POLL_INTERVAL_MS: "2000",
        OUTBOX_BATCH_SIZE: "200",
        OUTBOX_MAX_ATTEMPTS: "50",
        LOG_LEVEL: "error",
      }),
    );

    expect(config.NODE_ENV).toBe("production");
    expect(config.APP_URL).toBe("https://manuscript.example.com");
    expect(config.PORT).toBe(65535);
    expect(config.DB_POOL_MAX).toBe(50);
    expect(config.WORKER_DB_POOL_MAX).toBe(50);
    expect(config.WORKER_POLL_INTERVAL_MS).toBe(2000);
    expect(config.OUTBOX_BATCH_SIZE).toBe(200);
    expect(config.OUTBOX_MAX_ATTEMPTS).toBe(50);
    expect(config.LOG_LEVEL).toBe("error");
  });

  it("返回对象被冻结，外部无法改写", () => {
    const config = loadConfig(validEnv());
    const mutable = config as unknown as Record<string, unknown>;

    expect(Object.isFrozen(config)).toBe(true);
    expect(() => {
      mutable.PORT = 4000;
    }).toThrow(TypeError);
    expect(config.PORT).toBe(3000);
  });

  it("未知 env 键不进入配置", () => {
    const config = loadConfig(validEnv({ UNRELATED_FLAG: "1" }));

    expect(Object.keys(config)).not.toContain("UNRELATED_FLAG");
    expect("UNRELATED_FLAG" in config).toBe(false);
  });
});

describe("必填项缺失", () => {
  const requiredFields = ["DATABASE_URL", "SESSION_SECRET", "CURSOR_SECRET"] as const;

  for (const field of requiredFields) {
    it(`缺少 ${field} 时抛错，且错误信息含字段名`, () => {
      const env = validEnv();
      delete env[field];

      const error = errorOf(env);

      expect(error.message).toContain(field);
      expect(error.message).toContain("配置校验失败");
    });
  }

  it("DATABASE_URL 为空串时给出中文缺失提示", () => {
    expect(configError({ DATABASE_URL: "" }).message).toContain("缺少 DATABASE_URL");
  });
});

describe("密钥长度", () => {
  it("SESSION_SECRET 少于 32 字符被拒绝", () => {
    const message = configError({ SESSION_SECRET: "a".repeat(31) }).message;

    expect(message).toContain("SESSION_SECRET");
    expect(message).toContain("至少 32 个字符");
  });

  it("CURSOR_SECRET 少于 32 字符被拒绝", () => {
    const message = configError({ CURSOR_SECRET: "b".repeat(31) }).message;

    expect(message).toContain("CURSOR_SECRET");
    expect(message).toContain("至少 32 个字符");
  });

  it("恰好 32 字符被接受", () => {
    const config = loadConfig(validEnv());

    expect(config.SESSION_SECRET).toHaveLength(32);
    expect(config.CURSOR_SECRET).toHaveLength(32);
  });
});

describe("PORT 校验", () => {
  const invalidPorts = ["abc", "", "0", "-1", "65536", "3000.5", "NaN", "Infinity"];

  for (const value of invalidPorts) {
    it(`PORT=${JSON.stringify(value)} 被拒绝`, () => {
      expect(configError({ PORT: value }).message).toContain("PORT");
    });
  }

  const validPorts: Array<[string, number]> = [
    ["1", 1],
    ["3000", 3000],
    ["65535", 65535],
  ];

  for (const [value, expected] of validPorts) {
    it(`PORT=${value} 被接受并转为 ${expected}`, () => {
      expect(loadConfig(validEnv({ PORT: value })).PORT).toBe(expected);
    });
  }
});

describe("池与批处理数值边界", () => {
  it("DB_POOL_MAX 为 0 与 51 被拒绝", () => {
    expect(configError({ DB_POOL_MAX: "0" }).message).toContain("DB_POOL_MAX");
    expect(configError({ DB_POOL_MAX: "51" }).message).toContain("DB_POOL_MAX");
  });

  it("DB_POOL_MAX 边界 1 与 50 被接受", () => {
    expect(loadConfig(validEnv({ DB_POOL_MAX: "1" })).DB_POOL_MAX).toBe(1);
    expect(loadConfig(validEnv({ DB_POOL_MAX: "50" })).DB_POOL_MAX).toBe(50);
  });

  it("WORKER_DB_POOL_MAX 为 0 被拒绝", () => {
    expect(configError({ WORKER_DB_POOL_MAX: "0" }).message).toContain("WORKER_DB_POOL_MAX");
  });

  it("WORKER_POLL_INTERVAL_MS 小于 100 被拒绝，等于 100 被接受", () => {
    expect(configError({ WORKER_POLL_INTERVAL_MS: "99" }).message).toContain(
      "WORKER_POLL_INTERVAL_MS",
    );
    expect(loadConfig(validEnv({ WORKER_POLL_INTERVAL_MS: "100" })).WORKER_POLL_INTERVAL_MS).toBe(
      100,
    );
  });

  it("OUTBOX_BATCH_SIZE 为 0 与 201 被拒绝", () => {
    expect(configError({ OUTBOX_BATCH_SIZE: "0" }).message).toContain("OUTBOX_BATCH_SIZE");
    expect(configError({ OUTBOX_BATCH_SIZE: "201" }).message).toContain("OUTBOX_BATCH_SIZE");
  });

  it("OUTBOX_MAX_ATTEMPTS 为 0 与 51 被拒绝", () => {
    expect(configError({ OUTBOX_MAX_ATTEMPTS: "0" }).message).toContain("OUTBOX_MAX_ATTEMPTS");
    expect(configError({ OUTBOX_MAX_ATTEMPTS: "51" }).message).toContain("OUTBOX_MAX_ATTEMPTS");
  });
});

describe("枚举校验", () => {
  const invalidLogLevels = ["verbose", "INFO", ""];

  for (const value of invalidLogLevels) {
    it(`LOG_LEVEL=${JSON.stringify(value)} 被拒绝`, () => {
      expect(configError({ LOG_LEVEL: value }).message).toContain("LOG_LEVEL");
    });
  }

  it("LOG_LEVEL 四个合法值均被接受", () => {
    for (const level of ["debug", "info", "warn", "error"]) {
      expect(loadConfig(validEnv({ LOG_LEVEL: level })).LOG_LEVEL).toBe(level);
    }
  });

  it("NODE_ENV 非法值被拒绝", () => {
    expect(configError({ NODE_ENV: "staging" }).message).toContain("NODE_ENV");
  });

  it("APP_URL 非 URL 被拒绝", () => {
    expect(configError({ APP_URL: "not-a-url" }).message).toContain("APP_URL");
  });
});

describe("显式传参隔离", () => {
  it("不读取真实 process.env，只使用入参", () => {
    const originalPort = process.env.PORT;
    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.PORT = "9999";
    process.env.DATABASE_URL = "postgres://real-env/should-not-be-used";

    try {
      const config = loadConfig(validEnv());

      expect(config.PORT).toBe(3000);
      expect(config.DATABASE_URL).toBe(DATABASE_URL);
      expect(config.DATABASE_URL).not.toContain("should-not-be-used");
    } finally {
      if (originalPort === undefined) {
        delete process.env.PORT;
      } else {
        process.env.PORT = originalPort;
      }
      if (originalDatabaseUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = originalDatabaseUrl;
      }
    }
  });

  it("入参缺少必填项时抛错，即使真实 process.env 已被填充", () => {
    const originalDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = DATABASE_URL;

    try {
      const env = validEnv();
      delete env.DATABASE_URL;

      expect(() => loadConfig(env)).toThrow(/DATABASE_URL/);
    } finally {
      if (originalDatabaseUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = originalDatabaseUrl;
      }
    }
  });
});
