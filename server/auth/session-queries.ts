import { refreshSessionCsrf, revokeSessionById } from "../repositories/sessions";
import type { AuthContext } from "./context";
import { checkCsrf, deriveCsrfToken } from "./csrf";
import { UNAUTHENTICATED } from "./error-codes";
import { authFailure, authSuccess, type AuthOutcome } from "./outcome";
import { loadUsableSession } from "./session";

/**
 * 会话查询与登出（02 §14.3、§11）。
 *
 * CSRF 令牌由服务端密钥与会话令牌确定性派生（02 §14.4），同一会话内稳定：
 * 正常查询只读不写库；历史会话（哈希仍为旧的随机值）首次查询时迁移一次哈希。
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
  const rawToken = input.token;
  const row = await loadUsableSession(ctx.db, ctx, rawToken);
  if (row === null || rawToken === null || rawToken === undefined) {
    return authFailure<CurrentSession>(UNAUTHENTICATED);
  }
  const csrfToken = deriveCsrfToken(ctx.config.csrfSecret, rawToken);
  if (row.csrfTokenHash !== csrfToken.digest) {
    // 兼容旧会话：哈希不是派生值时一次性迁移，仍只落哈希不存明文。
    const updated = await ctx.db.transaction((transaction) =>
      refreshSessionCsrf(transaction, {
        sessionId: row.id,
        csrfTokenHash: csrfToken.digest,
        seenAt: ctx.clock(),
      }),
    );
    if (updated === 0) {
      return authFailure<CurrentSession>(UNAUTHENTICATED);
    }
  }
  return authSuccess({
    sessionId: row.id,
    userId: row.userId,
    csrfToken: csrfToken.token,
    expiresAt: row.expiresAt,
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
