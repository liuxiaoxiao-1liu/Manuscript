import { revokeOtherSessions } from "../repositories/sessions";
import { findUserById, updatePasswordHash } from "../repositories/users";
import type { AuthContext } from "./context";
import { INVALID_CREDENTIALS, INVALID_REQUEST, UNAUTHENTICATED } from "./error-codes";
import { authFailure, authSuccess, type AuthOutcome } from "./outcome";
import {
  checkPasswordPolicy,
  countCodePoints,
  hashPasswordForStorage,
  isUnusablePasswordHash,
} from "./password";

/**
 * 修改密码（02 §14.2）。
 *
 * 失败口径：新密码不合规 400 `invalid_request`；当前密码错误 401 `invalid_credentials`；
 * 会话指向的账号缺失 401 `unauthenticated`。成功后撤销该用户其他会话、保留当前会话。
 */

export interface ChangePasswordInput {
  readonly currentPassword: string;
  readonly newPassword: string;
  /** 当前请求所在的会话，撤销其他会话时保留它（02 §14.2）。 */
  readonly currentSessionId: string;
}

export interface ChangePasswordResult {
  readonly userId: string;
  readonly revokedSessions: number;
}

// 当前密码不按新密码策略校验（历史账号可能短于当前下限），但必须有上界，
// 否则超长入参会把一次 Argon2 计算放大成 CPU 消耗面（07 §6 入参校验）。
const MAX_CURRENT_PASSWORD_CODE_POINTS = 1024;

function hasValidShape(input: ChangePasswordInput): boolean {
  if (input.currentPassword === "") {
    return false;
  }
  if (countCodePoints(input.currentPassword) > MAX_CURRENT_PASSWORD_CODE_POINTS) {
    return false;
  }
  return input.currentSessionId !== "";
}

async function verifyCurrentPassword(
  ctx: AuthContext,
  userId: string,
  currentPassword: string,
): Promise<AuthOutcome<ChangePasswordResult> | null> {
  if (userId === "") {
    return authFailure(UNAUTHENTICATED);
  }
  const user = await findUserById(ctx.db, userId);
  if (user === null) {
    return authFailure(UNAUTHENTICATED);
  }
  if (isUnusablePasswordHash(user.passwordHash)) {
    // 与登录同口径：不可登录的哨兵行按凭据不匹配处理（02 §14.2「必备性」）。
    return authFailure(INVALID_CREDENTIALS);
  }
  const matched = await ctx.hasher.verify(user.passwordHash, currentPassword);
  return matched ? null : authFailure(INVALID_CREDENTIALS);
}

export async function changePassword(
  ctx: AuthContext,
  userId: string,
  input: ChangePasswordInput,
): Promise<AuthOutcome<ChangePasswordResult>> {
  if (
    !hasValidShape(input) ||
    checkPasswordPolicy(input.newPassword, ctx.config.password) !== null
  ) {
    return authFailure(INVALID_REQUEST);
  }
  const authFailureResult = await verifyCurrentPassword(ctx, userId, input.currentPassword);
  if (authFailureResult !== null) {
    return authFailureResult;
  }
  const passwordHash = await hashPasswordForStorage(
    ctx.hasher,
    ctx.config.password,
    input.newPassword,
  );
  const now = ctx.clock();
  const outcome = await ctx.db.transaction(async (transaction) => {
    const updated = await updatePasswordHash(transaction, {
      userId,
      passwordHash,
      updatedAt: now,
    });
    if (updated !== 1) {
      return authFailure<ChangePasswordResult>(UNAUTHENTICATED);
    }
    const revokedSessions = await revokeOtherSessions(transaction, {
      userId,
      keepSessionId: input.currentSessionId,
      at: now,
    });
    return authSuccess<ChangePasswordResult>({ userId, revokedSessions });
  });
  if (outcome.ok) {
    ctx.logger.info("auth.password_changed", {
      userId: outcome.value.userId,
      sessionId: input.currentSessionId,
      revokedSessions: outcome.value.revokedSessions,
    });
  }
  return outcome;
}
