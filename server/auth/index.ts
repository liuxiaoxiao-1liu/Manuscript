// 认证与会话的唯一入口（02 §14）。分层约束见 07 §3：本目录只有业务规则，
// 不依赖 Next 或 HTTP，入口层从这里取服务函数并自行组装响应与 Cookie。
export {
  DEFAULT_AUTH_CONFIG,
  SESSION_COOKIE_NAME,
  createAuthConfig,
  type AuthConfig,
  type AuthConfigOverrides,
  type PasswordConfig,
  type RateLimitConfig,
  type SessionConfig,
} from "./config";

export {
  checkPasswordPolicy,
  countCodePoints,
  createArgon2Hasher,
  isStorableHash,
  isUnusablePasswordHash,
  needsRehash,
  parseArgon2HashParams,
  UNUSABLE_PASSWORD_HASH,
  type Argon2HashParams,
  type PasswordHasher,
  type PasswordPolicyViolation,
} from "./password";

export {
  TOKEN_BYTES,
  generateToken,
  generateTokenWithDigest,
  matchesDigest,
  sha256Hex,
  timingSafeDigestEqual,
  type DigestComparator,
  type TokenDigest,
} from "./tokens";

export { checkCsrf, createCsrfToken, deriveCsrfToken, type CsrfCheck } from "./csrf";

export {
  createSlidingWindowLimiter,
  loginEmailKey,
  loginIpKey,
  registerIpKey,
  type RateLimiter,
  type SlidingWindowOptions,
} from "./rate-limit";

export { createAuthContext, type AuthContext, type CreateAuthContextOptions } from "./context";

export { authFailure, authSuccess, type AuthOutcome, type AuthFailure } from "./outcome";

export { INVALID_CREDENTIALS, INVALID_REQUEST, RATE_LIMITED, UNAUTHENTICATED } from "./error-codes";

export { displayNameFromEmail, isValidNormalizedEmail, normalizeEmail } from "./email";

export {
  insertIssuedSession,
  isSessionUsable,
  issueSession,
  loadUsableSession,
  revokeSession,
  rotateSession,
  validateSession,
  type IssuedSession,
  type SessionIdentity,
} from "./session";

export { getCurrentSession, logout, type CurrentSession } from "./session-queries";

export { login, register, type LoginInput, type RegisterInput } from "./account";

export {
  changePassword,
  type ChangePasswordInput,
  type ChangePasswordResult,
} from "./change-password";
