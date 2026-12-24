import { randomUUID } from "node:crypto";

import type { Executor, Transaction } from "../repositories";
import {
  findSessionByTokenHash,
  insertSession,
  revokeSessionById,
  type SessionRow,
} from "../repositories/sessions";
import type { AuthContext } from "./context";
import { deriveCsrfToken } from "./csrf";
import { UNAUTHENTICATED } from "./error-codes";
import { authFailure, authSuccess, type AuthOutcome } from "./outcome";
import { generateTokenWithDigest, sha256Hex } from "./tokens";

/**
 * 会话服务（02 §14.3）：issue / validate / rotate / revoke 四个入口，
 * 输入输出只有字符串与会话标识，不依赖 Next 或 HTTP。
 */

export interface IssuedSession {
  readonly sessionId: string;
  readonly userId: string;
  /** 明文，只允许进 Set-Cookie 与登录响应体。 */
  readonly sessionToken: string;
  /** 明文，只允许进登录 / 会话查询响应体。 */
  readonly csrfToken: string;
  readonly expiresAt: Date;
}

export interface SessionIdentity {
  readonly sessionId: string;
  readonly userId: string;
  readonly expiresAt: Date;
}

/** 02 §14.3 校验顺序的最后两步：未过期且未撤销。 */
export function isSessionUsable(
  row: Pick<SessionRow, "expiresAt" | "revokedAt">,
  at: Date,
): boolean {
  return row.revokedAt === null && row.expiresAt.getTime() > at.getTime();
}

/**
 * 按 02 §14.3 取 Cookie → 查 token_hash → 判有效，一次性完成；
 * 失效（不存在 / 已撤销 / 已过期）一律回 null，不区分原因。
 */
export async function loadUsableSession(
  executor: Executor,
  ctx: AuthContext,
  token: string | null | undefined,
): Promise<SessionRow | null> {
  if (token === null || token === undefined || token === "") {
    return null;
  }
  const row = await findSessionByTokenHash(executor, sha256Hex(token));
  if (row === null) {
    return null;
  }
  return isSessionUsable(row, ctx.clock()) ? row : null;
}

/** 02 §14.3：绝对有效期 `expires_at = issued_at + 30d`，不随活动续期。 */
export async function insertIssuedSession(
  transaction: Transaction,
  ctx: AuthContext,
  userId: string,
): Promise<IssuedSession> {
  const issuedAt = ctx.clock();
  const expiresAt = new Date(issuedAt.getTime() + ctx.config.session.absoluteTtlMs);
  const sessionToken = generateTokenWithDigest();
  const csrfToken = deriveCsrfToken(ctx.config.csrfSecret, sessionToken.token);
  const row = await insertSession(transaction, {
    id: randomUUID(),
    userId,
    tokenHash: sessionToken.digest,
    csrfTokenHash: csrfToken.digest,
    createdAt: issuedAt,
    lastSeenAt: issuedAt,
    expiresAt,
  });
  return {
    sessionId: row.id,
    userId,
    sessionToken: sessionToken.token,
    csrfToken: csrfToken.token,
    expiresAt,
  };
}

export async function issueSession(
  ctx: AuthContext,
  input: { readonly userId: string },
): Promise<IssuedSession> {
  return ctx.db.transaction((transaction) => insertIssuedSession(transaction, ctx, input.userId));
}

export async function validateSession(
  ctx: AuthContext,
  input: { readonly token: string | null | undefined },
): Promise<AuthOutcome<SessionIdentity>> {
  const row = await loadUsableSession(ctx.db, ctx, input.token);
  if (row === null) {
    return authFailure(UNAUTHENTICATED);
  }
  return authSuccess({ sessionId: row.id, userId: row.userId, expiresAt: row.expiresAt });
}

/**
 * 02 §14.3「登录成功即新建会话行」：轮换 = 撤销旧行 + 发新行，同一事务内完成，
 * 避免出现「旧行已撤销、新行没写成」的掉线窗口。撤销影响 0 行说明并发下已被撤销，
 * 按失效处理（401），不复活旧会话。
 */
export async function rotateSession(
  ctx: AuthContext,
  input: { readonly token: string | null | undefined },
): Promise<AuthOutcome<IssuedSession>> {
  return ctx.db.transaction(async (transaction) => {
    const row = await loadUsableSession(transaction, ctx, input.token);
    if (row === null) {
      return authFailure<IssuedSession>(UNAUTHENTICATED);
    }
    const revoked = await revokeSessionById(transaction, {
      sessionId: row.id,
      at: ctx.clock(),
    });
    if (revoked === 0) {
      return authFailure<IssuedSession>(UNAUTHENTICATED);
    }
    return authSuccess(await insertIssuedSession(transaction, ctx, row.userId));
  });
}

/** 02 §14.3：登出撤销当前会话，写 `revoked_at`；同一用户其他设备会话不受影响。 */
export async function revokeSession(
  ctx: AuthContext,
  input: { readonly token: string | null | undefined },
): Promise<AuthOutcome<{ readonly sessionId: string }>> {
  return ctx.db.transaction(async (transaction) => {
    const row = await loadUsableSession(transaction, ctx, input.token);
    if (row === null) {
      return authFailure<{ readonly sessionId: string }>(UNAUTHENTICATED);
    }
    const revoked = await revokeSessionById(transaction, {
      sessionId: row.id,
      at: ctx.clock(),
    });
    if (revoked === 0) {
      return authFailure<{ readonly sessionId: string }>(UNAUTHENTICATED);
    }
    return authSuccess({ sessionId: row.id });
  });
}
