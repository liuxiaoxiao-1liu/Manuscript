import { createLogger, type Logger } from "../observability/logger";
import type { Database } from "../repositories";
import { DEFAULT_AUTH_CONFIG, type AuthConfig } from "./config";
import { createArgon2Hasher, type PasswordHasher } from "./password";
import { createSlidingWindowLimiter, type RateLimiter } from "./rate-limit";

/**
 * 认证服务上下文（07 §3）。
 *
 * 服务函数只接收「库 + 配置 + 时钟 + 哈希器 + 限流器 + 日志」，
 * 不接触 Next / HTTP 上下文，因此单测可直接调用，将来拆服务也能整体搬走（ADR 0001）。
 */
export interface AuthContext {
  readonly db: Database;
  readonly config: AuthConfig;
  readonly clock: () => Date;
  readonly hasher: PasswordHasher;
  readonly limiter: RateLimiter;
  readonly logger: Logger;
}

export interface CreateAuthContextOptions {
  readonly db: Database;
  readonly config?: AuthConfig;
  readonly clock?: () => Date;
  readonly hasher?: PasswordHasher;
  readonly limiter?: RateLimiter;
  readonly logger?: Logger;
}

export function createAuthContext(options: CreateAuthContextOptions): AuthContext {
  const config = options.config ?? DEFAULT_AUTH_CONFIG;
  const clock = options.clock ?? (() => new Date());
  return {
    db: options.db,
    config,
    clock,
    hasher: options.hasher ?? createArgon2Hasher(config.password),
    limiter:
      options.limiter ??
      createSlidingWindowLimiter({
        windowMs: config.rateLimit.windowMs,
        clock,
        maxKeys: config.rateLimit.maxKeys,
      }),
    // 认证日志的最低级别由调用方（进程入口）注入；这里只保证结构统一。
    logger: options.logger ?? createLogger("auth", "info"),
  };
}
