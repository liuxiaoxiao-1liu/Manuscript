import { randomUUID } from "node:crypto";

import { asUniqueViolation } from "../repositories";
import type { UniqueViolation } from "../repositories";
import { findUserByEmail, insertUser, updatePasswordHash } from "../repositories/users";
import type { AuthContext } from "./context";
import { displayNameFromEmail, isValidNormalizedEmail, normalizeEmail } from "./email";
import { INVALID_CREDENTIALS, INVALID_REQUEST, RATE_LIMITED } from "./error-codes";
import { authFailure, authSuccess, type AuthOutcome } from "./outcome";
import {
  checkPasswordPolicy,
  countCodePoints,
  hashPasswordForStorage,
  isUnusablePasswordHash,
  needsRehash,
  type PasswordHasher,
} from "./password";
import { loginEmailKey, loginIpKey, registerIpKey } from "./rate-limit";
import { insertIssuedSession, type IssuedSession } from "./session";
import { generateToken } from "./tokens";

/**
 * 注册与登录服务（02 §14.1、§14.2、§14.5）。
 *
 * 不写路由、不拼响应信封；只回 `IssuedSession`（会话令牌 + CSRF 令牌 + 用户 ID）
 * 或一个业务码，HTTP 映射与 Cookie 属性在入口层（07 §3）。
 */

export interface RegisterInput {
  readonly email: string;
  readonly password: string;
  readonly sourceIp: string;
}

export interface LoginInput {
  readonly email: string;
  readonly password: string;
  readonly sourceIp: string;
}

// 登录不按注册策略校验密码（历史账号可能短于当前下限），但必须有上界，
// 否则超长入参会把一次 Argon2 计算放大成 CPU 消耗面（07 §6 入参校验）。
const MAX_LOGIN_PASSWORD_CODE_POINTS = 1024;

const USERS_EMAIL_CONSTRAINT = "users_email_normalized_uq";

// 每个哈希器只算一次「诱饵哈希」：02 §14.2 要求未知邮箱路径耗时等价，
// 而诱饵哈希本身不能在每次登录时重算，否则请求耗时反而更高。
const dummyHashes = new WeakMap<PasswordHasher, Promise<string>>();

function dummyHashFor(ctx: AuthContext): Promise<string> {
  const cached = dummyHashes.get(ctx.hasher);
  if (cached !== undefined) {
    return cached;
  }
  const created = ctx.hasher.hash(generateToken());
  dummyHashes.set(ctx.hasher, created);
  return created;
}

async function verifyWithDummyHash(ctx: AuthContext, password: string): Promise<void> {
  await ctx.hasher.verify(await dummyHashFor(ctx), password);
}

const MAX_CAUSE_DEPTH = 5;

/**
 * ORM 会把驱动错误包一层并保留原始 `cause`（07 §4「保留原始 cause」），
 * 唯一冲突的 SQLSTATE 与约束名在内层，因此这里沿 cause 链找，不修改驱动或仓储。
 */
function unwrapUniqueViolation(error: unknown): UniqueViolation | null {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth += 1) {
    const violation = asUniqueViolation(current);
    if (violation !== null) {
      return violation;
    }
    if (!(current instanceof Error) || current.cause === undefined) {
      return null;
    }
    current = current.cause;
  }
  return null;
}

function isDuplicateEmail(error: unknown): boolean {
  const violation = unwrapUniqueViolation(error);
  if (violation === null) {
    return false;
  }
  if (violation.constraint === undefined) {
    throw error;
  }
  return violation.constraint === USERS_EMAIL_CONSTRAINT;
}

/**
 * 02 §14.2 / 01 §8：失败响应与审计日志同形 —— 只记业务码，不记邮箱与密码，
 * 这样日志既不能反向区分账号是否存在，也不成为凭据泄漏面（07 §4 脱敏）。
 */
function rejectCredentials(ctx: AuthContext, emailKey: string): AuthOutcome<IssuedSession> {
  ctx.limiter.record(emailKey);
  ctx.logger.warn("auth.login_failed", { code: INVALID_CREDENTIALS });
  return authFailure(INVALID_CREDENTIALS);
}

async function hashForStorage(ctx: AuthContext, password: string): Promise<string> {
  return hashPasswordForStorage(ctx.hasher, ctx.config.password, password);
}

/** 02 §14.1：注册即建会话（视为已登录），并写入 `email_verified_at`。 */
export async function register(
  ctx: AuthContext,
  input: RegisterInput,
): Promise<AuthOutcome<IssuedSession>> {
  const limiterKey = registerIpKey(input.sourceIp);
  if (ctx.limiter.isLimited(limiterKey, ctx.config.rateLimit.registerIpAttempts)) {
    return authFailure(RATE_LIMITED);
  }
  ctx.limiter.record(limiterKey);

  const emailNormalized = normalizeEmail(input.email);
  if (!isValidNormalizedEmail(emailNormalized)) {
    return authFailure(INVALID_REQUEST);
  }
  if (checkPasswordPolicy(input.password, ctx.config.password) !== null) {
    return authFailure(INVALID_REQUEST);
  }

  // 先算哈希再插入：重复邮箱与成功注册都付同样的哈希成本，耗时不可区分（01 §8 统一口径）。
  const passwordHash = await hashForStorage(ctx, input.password);

  try {
    const session = await ctx.db.transaction(async (transaction) => {
      const user = await insertUser(transaction, {
        id: randomUUID(),
        emailNormalized,
        displayName: displayNameFromEmail(emailNormalized),
        passwordHash,
        emailVerifiedAt: ctx.clock(),
      });
      return insertIssuedSession(transaction, ctx, user.id);
    });
    ctx.logger.info("auth.register", { userId: session.userId, sessionId: session.sessionId });
    return authSuccess(session);
  } catch (error) {
    if (isDuplicateEmail(error)) {
      return authFailure(INVALID_REQUEST);
    }
    throw error;
  }
}

/**
 * 02 §14.5：先判阈值再校验，超阈值直接 429，不让撞库方靠响应差异分辨账号；
 * IP 维度计「尝试」，邮箱维度计「失败」，所以这里只记 IP。
 */
function checkLoginRateLimit(
  ctx: AuthContext,
  emailNormalized: string,
  sourceIp: string,
): AuthOutcome<never> | null {
  const ipKey = loginIpKey(sourceIp);
  const emailKey = loginEmailKey(emailNormalized);
  const limited =
    ctx.limiter.isLimited(ipKey, ctx.config.rateLimit.loginIpAttempts) ||
    ctx.limiter.isLimited(emailKey, ctx.config.rateLimit.loginEmailFailures);
  if (limited) {
    return authFailure(RATE_LIMITED);
  }
  ctx.limiter.record(ipKey);
  return null;
}

/** 登录只挡形状，不复用注册的 12–128 策略：历史账号可能短于当前下限（02 §14.2）。 */
function validateLoginShape(emailNormalized: string, password: string): AuthOutcome<never> | null {
  if (!isValidNormalizedEmail(emailNormalized)) {
    return authFailure(INVALID_REQUEST);
  }
  if (password === "" || countCodePoints(password) > MAX_LOGIN_PASSWORD_CODE_POINTS) {
    return authFailure(INVALID_REQUEST);
  }
  return null;
}

/** 02 §14.2：参数升级时在登录成功路径上重算哈希；重计算在事务外完成（07 §8.2）。 */
async function issueLoginSession(
  ctx: AuthContext,
  user: { readonly id: string; readonly passwordHash: string },
  password: string,
): Promise<IssuedSession> {
  const upgradedHash = needsRehash(user.passwordHash, ctx.config.password)
    ? await hashForStorage(ctx, password)
    : null;

  return ctx.db.transaction(async (transaction) => {
    if (upgradedHash !== null) {
      await updatePasswordHash(transaction, {
        userId: user.id,
        passwordHash: upgradedHash,
        updatedAt: ctx.clock(),
      });
    }
    return insertIssuedSession(transaction, ctx, user.id);
  });
}

/**
 * 02 §14.2：登录失败一律 401 `invalid_credentials`，未知邮箱与密码错误走同一条路径：
 * 都执行一次哈希校验、都计入邮箱维度的失败次数、返回同一个码。
 */
export async function login(
  ctx: AuthContext,
  input: LoginInput,
): Promise<AuthOutcome<IssuedSession>> {
  const emailNormalized = normalizeEmail(input.email);
  const emailKey = loginEmailKey(emailNormalized);

  const limited = checkLoginRateLimit(ctx, emailNormalized, input.sourceIp);
  if (limited !== null) {
    return limited;
  }
  const invalidInput = validateLoginShape(emailNormalized, input.password);
  if (invalidInput !== null) {
    return invalidInput;
  }

  const user = await findUserByEmail(ctx.db, emailNormalized);
  if (user === null || isUnusablePasswordHash(user.passwordHash)) {
    // 不可登录的哨兵行与「邮箱不存在」同路径：都付一次等价校验，都回 invalid_credentials。
    await verifyWithDummyHash(ctx, input.password);
    return rejectCredentials(ctx, emailKey);
  }
  const passwordHash = user.passwordHash;

  const matched = await ctx.hasher.verify(passwordHash, input.password);
  if (!matched) {
    return rejectCredentials(ctx, emailKey);
  }

  const session = await issueLoginSession(ctx, { id: user.id, passwordHash }, input.password);
  ctx.logger.info("auth.login", { userId: user.id, sessionId: session.sessionId });
  return authSuccess(session);
}
