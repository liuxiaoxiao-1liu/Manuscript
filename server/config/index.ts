import { z } from "zod";

const DEFAULT_APP_URL = "http://localhost:3000";

// 只接受规范十进制整数，避免 "1e3"、"0x10"、" 3000 " 被静默解释成另一个值（07 §5）。
const integerFromEnv = (fallback: number, min: number, max: number) =>
  z.preprocess(
    (value) => (value === undefined ? String(fallback) : value),
    z
      .string()
      .regex(/^\d+$/, "必须是非负十进制整数")
      .transform((value) => Number(value))
      .pipe(z.number().int().min(min).max(max)),
  );

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().url().optional(),
  DATABASE_URL: z.string().min(1, "缺少 DATABASE_URL"),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET 至少 32 个字符"),
  CURSOR_SECRET: z.string().min(32, "CURSOR_SECRET 至少 32 个字符"),
  PORT: integerFromEnv(3000, 1, 65535),
  DB_POOL_MAX: integerFromEnv(10, 1, 50),
  WORKER_DB_POOL_MAX: integerFromEnv(4, 1, 50),
  WORKER_POLL_INTERVAL_MS: integerFromEnv(1000, 100, 3_600_000),
  OUTBOX_BATCH_SIZE: integerFromEnv(20, 1, 200),
  OUTBOX_MAX_ATTEMPTS: integerFromEnv(5, 1, 50),
  // 02 §14.5：只信任代理链最右侧写入的来源地址；0 表示忽略 X-Forwarded-For。
  TRUSTED_PROXY_HOPS: integerFromEnv(1, 0, 10),
  // 02 §14.5：进程内限流桶键数上限。
  RATE_LIMIT_MAX_KEYS: integerFromEnv(10_000, 100, 1_000_000),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

type ParsedEnv = z.infer<typeof envSchema>;

export type AppConfig = Readonly<Omit<ParsedEnv, "APP_URL"> & { APP_URL: string }>;

let cached: AppConfig | null = null;

// 07 §5：配置在启动时校验必填项并 fail-fast，默认值只用于本地开发。
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("；");
    throw new Error(`配置校验失败：${detail}`);
  }

  const { APP_URL, ...rest } = parsed.data;
  if (rest.NODE_ENV === "production" && !APP_URL) {
    throw new Error("配置校验失败：APP_URL: 生产环境必须显式配置，不能回落到 localhost");
  }

  return Object.freeze({ ...rest, APP_URL: APP_URL ?? DEFAULT_APP_URL });
}

export function getConfig(): AppConfig {
  cached ??= loadConfig();
  return cached;
}
