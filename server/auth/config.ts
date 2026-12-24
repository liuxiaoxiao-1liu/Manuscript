/**
 * 认证与会话的配置层（02 §14）。
 *
 * 阈值与算法参数集中在这里，调用点只读配置对象，不写字面量（02 §14.5「阈值常量集中在配置层」）。
 * 注意：本项目未经 owner 批准不改 `.env.example`，因此这里不读进程环境变量；
 * 需要环境覆盖时由配置层 owner 统一登记后接入（见交付说明「未覆盖项」）。
 */

/** 01 §7：会话载体 Cookie 名。属性由 HTTP 边界按 02 §14.3 设置，本层只管名字。 */
export const SESSION_COOKIE_NAME = "ms_session";

export interface PasswordConfig {
  /** Argon2id 内存成本，单位 KiB。 */
  readonly memoryCost: number;
  readonly timeCost: number;
  readonly parallelism: number;
  /** 02 §14.2：12–128 个码点。 */
  readonly minLength: number;
  readonly maxLength: number;
}

export interface SessionConfig {
  /** 02 §14.3：绝对有效期 30 天，不随活动续期。 */
  readonly absoluteTtlMs: number;
}

export interface RateLimitConfig {
  /** 02 §14.5：15 分钟滚动窗口。 */
  readonly windowMs: number;
  /** 02 §14.5：同一来源 IP 登录尝试上限。 */
  readonly loginIpAttempts: number;
  /** 02 §14.5：同一规范化邮箱登录失败上限。 */
  readonly loginEmailFailures: number;
  /** 02 §14.5：同一来源 IP 注册尝试上限。 */
  readonly registerIpAttempts: number;
  /** 02 §14.5：进程内限流桶键数上限，超限先清过期桶再按最早写入淘汰。 */
  readonly maxKeys: number;
}

export interface AuthConfig {
  readonly password: PasswordConfig;
  readonly session: SessionConfig;
  readonly rateLimit: RateLimitConfig;
  /** 02 §14.4：CSRF 令牌派生密钥（生产由 SESSION_SECRET 注入，≥32 字符）。 */
  readonly csrfSecret: string;
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export const DEFAULT_AUTH_CONFIG: AuthConfig = Object.freeze({
  password: Object.freeze({
    memoryCost: 65_536,
    timeCost: 3,
    parallelism: 1,
    minLength: 12,
    maxLength: 128,
  }),
  session: Object.freeze({ absoluteTtlMs: 30 * DAY_MS }),
  csrfSecret: "development-only-csrf-secret-at-least-32-characters",
  rateLimit: Object.freeze({
    windowMs: 15 * MINUTE_MS,
    loginIpAttempts: 20,
    loginEmailFailures: 10,
    registerIpAttempts: 5,
    maxKeys: 10_000,
  }),
});

export interface AuthConfigOverrides {
  readonly password?: Partial<PasswordConfig>;
  readonly session?: Partial<SessionConfig>;
  readonly rateLimit?: Partial<RateLimitConfig>;
  readonly csrfSecret?: string;
}

function requirePositiveInt(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new TypeError(`${label} 必须是正整数，实际为 ${String(value)}`);
  }
}

/**
 * 只在测试与显式配置装配处使用：合并覆盖项后做一次形状校验，
 * 避免「阈值写成 0」这类配置错误变成运行期静默放行。
 */
export function createAuthConfig(overrides: AuthConfigOverrides = {}): AuthConfig {
  const password: PasswordConfig = { ...DEFAULT_AUTH_CONFIG.password, ...overrides.password };
  const session: SessionConfig = { ...DEFAULT_AUTH_CONFIG.session, ...overrides.session };
  const rateLimit: RateLimitConfig = { ...DEFAULT_AUTH_CONFIG.rateLimit, ...overrides.rateLimit };

  requirePositiveInt(password.memoryCost, "password.memoryCost");
  requirePositiveInt(password.timeCost, "password.timeCost");
  requirePositiveInt(password.parallelism, "password.parallelism");
  requirePositiveInt(password.minLength, "password.minLength");
  requirePositiveInt(password.maxLength, "password.maxLength");
  if (password.minLength > password.maxLength) {
    throw new TypeError("password.minLength 不得大于 password.maxLength（02 §14.2）");
  }
  requirePositiveInt(session.absoluteTtlMs, "session.absoluteTtlMs");
  requirePositiveInt(rateLimit.windowMs, "rateLimit.windowMs");
  requirePositiveInt(rateLimit.loginIpAttempts, "rateLimit.loginIpAttempts");
  requirePositiveInt(rateLimit.loginEmailFailures, "rateLimit.loginEmailFailures");
  requirePositiveInt(rateLimit.registerIpAttempts, "rateLimit.registerIpAttempts");
  requirePositiveInt(rateLimit.maxKeys, "rateLimit.maxKeys");
  const csrfSecret = overrides.csrfSecret ?? DEFAULT_AUTH_CONFIG.csrfSecret;
  if (typeof csrfSecret !== "string" || csrfSecret.length < 32) {
    throw new TypeError("csrfSecret 至少 32 个字符（02 §14.4）");
  }

  return Object.freeze({
    password: Object.freeze(password),
    session: Object.freeze(session),
    rateLimit: Object.freeze(rateLimit),
    csrfSecret,
  });
}
