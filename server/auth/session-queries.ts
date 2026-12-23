import { refreshSessionCsrf, revokeSessionById } from "../repositories/sessions";
import type { AuthContext } from "./context";
import { checkCsrf, createCsrfToken } from "./csrf";
import { UNAUTHENTICATED } from "./error-codes";
import { authFailure, authSuccess, type AuthOutcome } from "./outcome";
import { loadUsableSession } from "./session";

/**
 * 会话查询与登出（02 §14.3、§11）。
 *
 * 会话查询要「返回当前身份与 CSRF 令牌」，而服务端只存哈希（§14.4），
 * 因此每次查询都轮换一次 CSRF 令牌并换掉哈希：这是唯一既满足「只存哈希」
 * 又能重新下发令牌的口径（见交付说明「文档回写建议」）。
 */

export interface CurrentSession {
  readonly sessionId: string;
  readonly userId: string;
  readonly csrfToken: string;
  readonly expiresAt: Date;
}

export async function getCurrentSession(
  ctx: AuthContext,
  input: { readonly token: string | null | undefined },
): Promise<AuthOutcome<CurrentSession>> {
  return ctx.db.transaction(async (transaction) => {
    const row = await loadUsableSession(transaction, ctx, input.token);
    if (row === null) {
      return authFailure<CurrentSession>(UNAUTHENTICATED);
    }
    const csrfToken = createCsrfToken();
    const updated = await refreshSessionCsrf(transaction, {
      sessionId: row.id,
      csrfTokenHash: csrfToken.digest,
      seenAt: ctx.clock(),
    });
    if (updated === 0) {
      return authFailure<CurrentSession>(UNAUTHENTICATED);
    }
    return authSuccess({
      sessionId: row.id,
      userId: row.userId,
      csrfToken: csrfToken.token,
      expiresAt: row.expiresAt,
    });
  });
}

/**
 * 02 §11：登出属写操作，未登录先 401，已登录但 CSRF 缺失/不匹配再 403；
 * 顺序固定（先身份后令牌），避免用 403 暗示「这条 Cookie 是不是有效的」。
 */
export async function logout(
  ctx: AuthContext,
  input: {
    readonly token: string | null | undefined;
    readonly csrfToken: string | null | undefined;
  },
): Promise<AuthOutcome<{ readonly sessionId: string }>> {
  return ctx.db.transaction(async (transaction) => {
    const row = await loadUsableSession(transaction, ctx, input.token);
    if (row === null) {
      return authFailure<{ readonly sessionId: string }>(UNAUTHENTICATED);
    }
    const csrf = checkCsrf(row.csrfTokenHash, input.csrfToken);
    if (!csrf.ok) {
      return authFailure<{ readonly sessionId: string }>(csrf.code);
    }
    const revoked = await revokeSessionById(transaction, {
      sessionId: row.id,
      at: ctx.clock(),
    });
    if (revoked === 0) {
      return authFailure<{ readonly sessionId: string }>(UNAUTHENTICATED);
    }
    ctx.logger.info("auth.logout", { userId: row.userId, sessionId: row.id });
    return authSuccess({ sessionId: row.id });
  });
}
