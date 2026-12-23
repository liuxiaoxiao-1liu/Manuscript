import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLogger, type LogLevel } from "@server/observability/logger";

interface LogLine {
  timestamp: string;
  level: string;
  service: string;
  message: string;
  [key: string]: unknown;
}

let chunks: string[] = [];

function lines(): string[] {
  return chunks
    .join("")
    .split("\n")
    .filter((line) => line.length > 0);
}

function raw(): string {
  return chunks.join("");
}

function parseLine(index = 0): LogLine {
  const line = lines()[index];
  if (line === undefined) {
    throw new Error(`期望第 ${index} 行日志存在，实际共 ${lines().length} 行`);
  }
  return JSON.parse(line) as LogLine;
}

function levels(): string[] {
  return lines().map((line) => (JSON.parse(line) as LogLine).level);
}

beforeEach(() => {
  chunks = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
    chunks.push(typeof chunk === "string" ? chunk : String(chunk));
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("结构化输出", () => {
  it("一次调用输出一行合法 JSON，含 timestamp/level/service/message", () => {
    const logger = createLogger("api", "info");

    logger.info("会话创建成功");

    expect(raw().endsWith("\n")).toBe(true);
    expect(lines()).toHaveLength(1);

    const line = parseLine();
    expect(Object.keys(line)).toEqual(["timestamp", "level", "service", "message"]);
    expect(line.level).toBe("info");
    expect(line.service).toBe("api");
    expect(line.message).toBe("会话创建成功");
    expect(line.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(new Date(line.timestamp).toISOString()).toBe(line.timestamp);
  });

  it("附带字段合并进同一行，输出仍为单行", () => {
    const logger = createLogger("worker", "debug");

    logger.info("outbox 投递", {
      requestId: "rid-1",
      route: "/api/mrs/1/merge",
      latency: 37,
      errorCode: "none",
    });

    expect(raw().split("\n")).toHaveLength(2);
    expect(lines()).toHaveLength(1);

    const line = parseLine();
    expect(line.requestId).toBe("rid-1");
    expect(line.route).toBe("/api/mrs/1/merge");
    expect(line.latency).toBe(37);
    expect(line.errorCode).toBe("none");
  });

  it("多级别的方法名写入对应 level 字段", () => {
    const logger = createLogger("api", "debug");

    logger.debug("d");
    logger.info("i");
    logger.warn("w");
    logger.error("e");

    expect(levels()).toEqual(["debug", "info", "warn", "error"]);
    expect(lines().map((line) => (JSON.parse(line) as LogLine).message)).toEqual([
      "d",
      "i",
      "w",
      "e",
    ]);
  });
});

describe("级别过滤", () => {
  const cases: Array<{ min: LogLevel; expected: string[] }> = [
    { min: "debug", expected: ["debug", "info", "warn", "error"] },
    { min: "info", expected: ["info", "warn", "error"] },
    { min: "warn", expected: ["warn", "error"] },
    { min: "error", expected: ["error"] },
  ];

  for (const { min, expected } of cases) {
    it(`最小级别 ${min} 时只输出 ${expected.join("/")}`, () => {
      const logger = createLogger("worker", min);

      logger.debug("d");
      logger.info("i");
      logger.warn("w");
      logger.error("e");

      expect(lines()).toHaveLength(expected.length);
      expect(levels()).toEqual(expected);
    });
  }

  it("低于最小级别的日志完全不写 stdout", () => {
    const logger = createLogger("worker", "error");

    logger.debug("d");
    logger.info("i");
    logger.warn("w");

    expect(chunks).toEqual([]);
    expect(raw()).toBe("");
  });
});

describe("敏感字段脱敏", () => {
  const sensitiveFields = {
    token: "tok_live_9f8e7d",
    accessToken: "at_live_123456",
    refresh_token: "rt_live_abcdef",
    secret: "sec_live_0001",
    SESSION_SECRET: "sess_secret_value",
    password: "P@ssw0rd!",
    Authorization: "Bearer header.payload.signature",
    cookie: "ms_session=cookie-value",
  };

  it("敏感键统一替换为 [redacted]，原始值不出现在输出中", () => {
    const logger = createLogger("api", "info");

    logger.warn("登录失败", { ...sensitiveFields, route: "/api/sessions", attempt: 3 });

    const line = parseLine();
    for (const key of Object.keys(sensitiveFields)) {
      expect(line[key]).toBe("[redacted]");
    }
    expect(line.route).toBe("/api/sessions");
    expect(line.attempt).toBe(3);

    const text = raw();
    for (const value of Object.values(sensitiveFields)) {
      expect(text).not.toContain(value);
    }
  });

  it("无关键保持原值", () => {
    const logger = createLogger("api", "info");

    logger.info("列表查询", { userId: "u-1", latency: 12, route: "/api/projects" });

    const line = parseLine();
    expect(line.userId).toBe("u-1");
    expect(line.latency).toBe(12);
    expect(line.route).toBe("/api/projects");
  });

  it("嵌套对象里的敏感键也不得泄漏", () => {
    const logger = createLogger("api", "info");

    logger.info("创建会话", {
      context: { userId: "u-1", password: "nested-x", token: "nested-y" },
    });

    const text = raw();
    expect(text).not.toContain("nested-x");
    expect(text).not.toContain("nested-y");
  });
});

describe("保留字段不可被业务字段覆盖", () => {
  it("业务字段不覆盖 timestamp/level/service/message", () => {
    const logger = createLogger("api", "info");

    logger.info("真实消息", {
      timestamp: "1970-01-01T00:00:00.000Z",
      level: "error",
      service: "伪造服务",
      message: "伪造消息",
      route: "/api/mrs/1",
    });

    const line = parseLine();
    expect(line.level).toBe("info");
    expect(line.service).toBe("api");
    expect(line.message).toBe("真实消息");
    expect(line.timestamp).not.toBe("1970-01-01T00:00:00.000Z");
    expect(line.route).toBe("/api/mrs/1");
  });
});
