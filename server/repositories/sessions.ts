import { and, eq, gt, isNull, ne } from "drizzle-orm";

import { sessions } from "../../db/schema";
import type { Executor, Transaction } from "./db-types";

// 02 §14.3：服务端只存 token_hash 与 csrf_token_hash，明文只出现在 Set-Cookie 与登录响应体。
const sessionColumns = {
  id: sessions.id,
  userId: sessions.userId,
  tokenHash: sessions.tokenHash,
  csrfTokenHash: sessions.csrfTokenHash,
  createdAt: sessions.createdAt,
  lastSeenAt: sessions.lastSeenAt,
  expiresAt: sessions.expiresAt,
  revokedAt: sessions.revokedAt,
} as const;

export interface SessionRow {
  readonly id: string;
  readonly userId: string;
  readonly tokenHash: string;
  readonly csrfTokenHash: string;
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
}

export interface InsertSessionInput {
  readonly id: string;
  readonly userId: string;
  readonly tokenHash: string;
  readonly csrfTokenHash: string;
  readonly createdAt: Date;
  readonly lastSeenAt: Date;
  readonly expiresAt: Date;
}

export async function insertSession(
  transaction: Transaction,
  input: InsertSessionInput,
): Promise<SessionRow> {
  const rows = await transaction.insert(sessions).values(input).returning(sessionColumns);
  const row = rows[0];
  if (row === undefined) {
    throw new Error("插入会话未返回行");
  }
  return row;
}

export async function findSessionByTokenHash(
  executor: Executor,
  tokenHash: string,
): Promise<SessionRow | null> {
  const rows = await executor
    .select(sessionColumns)
    .from(sessions)
    .where(eq(sessions.tokenHash, tokenHash))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * 登出与轮换都靠条件 UPDATE 收口：`revoked_at IS NULL` 保证同一会话只会被撤销一次，
 * 后到的并发请求拿到 0 行，而不是把已撤销的会话「续」回来（02 §14.3）。
 */
export async function revokeSessionById(
  transaction: Transaction,
  input: { readonly sessionId: string; readonly at: Date },
): Promise<number> {
  const rows = await transaction
    .update(sessions)
    .set({ revokedAt: input.at })
    .where(and(eq(sessions.id, input.sessionId), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id });
  return rows.length;
}

/** 02 §14.2：修改密码后撤销该用户**其他**会话，仅保留当前会话；条件 UPDATE 避免重复撤销。 */
export async function revokeOtherSessions(
  transaction: Transaction,
  input: { readonly userId: string; readonly keepSessionId: string; readonly at: Date },
): Promise<number> {
  const rows = await transaction
    .update(sessions)
    .set({ revokedAt: input.at })
    .where(
      and(
        eq(sessions.userId, input.userId),
        ne(sessions.id, input.keepSessionId),
        isNull(sessions.revokedAt),
      ),
    )
    .returning({ id: sessions.id });
  return rows.length;
}

/**
 * 会话查询会重新下发 CSRF 令牌（02 §14.3），而服务端只存哈希（02 §14.4），
 * 因此这里换掉哈希而不是读回明文；条件与校验同源，已过期或已撤销的会话拿不到新令牌。
 */
export async function refreshSessionCsrf(
  transaction: Transaction,
  input: {
    readonly sessionId: string;
    readonly csrfTokenHash: string;
    readonly seenAt: Date;
  },
): Promise<number> {
  const rows = await transaction
    .update(sessions)
    .set({ csrfTokenHash: input.csrfTokenHash, lastSeenAt: input.seenAt })
    .where(
      and(
        eq(sessions.id, input.sessionId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, input.seenAt),
      ),
    )
    .returning({ id: sessions.id });
  return rows.length;
}

/** 02 §14.3：`last_seen_at` 只用于审计，不参与有效期计算。 */
export async function touchSessionLastSeen(
  transaction: Transaction,
  input: { readonly sessionId: string; readonly seenAt: Date },
): Promise<number> {
  const rows = await transaction
    .update(sessions)
    .set({ lastSeenAt: input.seenAt })
    .where(and(eq(sessions.id, input.sessionId), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id });
  return rows.length;
}
