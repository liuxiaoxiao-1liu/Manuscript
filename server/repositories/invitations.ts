import { and, asc, count, eq, gt, isNull, sql, type SQL } from "drizzle-orm";

import { INVITE_ROLE, invitations, projects } from "../../db/schema";
import type { CursorPayload } from "../http/pagination";
import type { Executor, Transaction } from "./db-types";

export const INVITE_ROLES = INVITE_ROLE;

export type InviteRole = (typeof INVITE_ROLE)[number];

const invitationColumns = {
  id: invitations.id,
  projectId: invitations.projectId,
  tokenHash: invitations.tokenHash,
  inviteeIdentityType: invitations.inviteeIdentityType,
  normalizedValue: invitations.normalizedValue,
  role: invitations.role,
  expiresAt: invitations.expiresAt,
  usedAt: invitations.usedAt,
  revokedAt: invitations.revokedAt,
  createdAt: invitations.createdAt,
} as const;

export type InvitationRow = Pick<typeof invitations.$inferSelect, keyof typeof invitationColumns>;

export interface CreateInvitationRecordInput {
  readonly id: string;
  readonly projectId: string;
  readonly tokenHash: string;
  readonly inviteeIdentityType: string;
  readonly normalizedValue: string;
  readonly role: InviteRole;
  readonly expiresAt: Date;
}

// 02 §7：只存 token_hash；唯一索引 (token_hash) 是并发的最终裁决，冲突返回 null 由 service 处理。
export async function createInvitation(
  transaction: Transaction,
  input: CreateInvitationRecordInput,
): Promise<InvitationRow | null> {
  const rows = await transaction
    .insert(invitations)
    .values(input)
    .onConflictDoNothing({ target: invitations.tokenHash })
    .returning(invitationColumns);
  return rows[0] ?? null;
}

export async function findInvitationByTokenHash(
  executor: Executor,
  tokenHash: string,
): Promise<InvitationRow | null> {
  const rows = await executor
    .select(invitationColumns)
    .from(invitations)
    .where(eq(invitations.tokenHash, tokenHash))
    .limit(1);
  return rows[0] ?? null;
}

export async function findInvitationById(
  executor: Executor,
  invitationId: string,
): Promise<InvitationRow | null> {
  const rows = await executor
    .select(invitationColumns)
    .from(invitations)
    .where(eq(invitations.id, invitationId))
    .limit(1);
  return rows[0] ?? null;
}

export interface RevokeInvitationInput {
  readonly invitationId: string;
  readonly projectId: string;
  readonly at: Date;
}

// 02 §7：撤销与兑换争用同一行，条件 UPDATE 只允许未用、未撤销、未过期的行被撤销。
export async function revokeInvitation(
  transaction: Transaction,
  input: RevokeInvitationInput,
): Promise<number> {
  const rows = await transaction
    .update(invitations)
    .set({ revokedAt: input.at })
    .where(
      and(
        eq(invitations.id, input.invitationId),
        eq(invitations.projectId, input.projectId),
        isNull(invitations.usedAt),
        isNull(invitations.revokedAt),
        gt(invitations.expiresAt, input.at),
      ),
    )
    .returning({ id: invitations.id });
  return rows.length;
}

/** 02 §7：邀请身份类型取值域仅 email；创建入口已收紧为 email-only。 */
export const INVITE_IDENTITY_EMAIL = "email";

/**
 * 待处理口径（01 §5.1、02 §7）：未使用、未撤销、未过期。
 * 已过期 / 已撤销 / 已用的邀请不进列表；归档项目对「收到的邀请」仍展示（邀请由项目方发出，
 * 兑换时统一返 410，读取列表不泄露项目状态）。
 */
function pendingInvitationPredicate(now: Date): SQL {
  const predicate = and(
    isNull(invitations.usedAt),
    isNull(invitations.revokedAt),
    gt(invitations.expiresAt, now),
  );
  if (predicate === undefined) {
    throw new TypeError("邀请列表谓词不能为空");
  }
  return predicate;
}

/** 游标排序键取微秒精度 UTC 串，与 `mr-page.ts` / `notification-page.ts` 同口径。 */
const INVITATION_SORT_KEY = sql<string>`to_char(${invitations.expiresAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

function invitationCursorCondition(cursor: CursorPayload): SQL {
  return sql`(${invitations.expiresAt}, ${invitations.id}) > (${String(cursor.sortKey)}::timestamptz, ${String(cursor.id)}::text)`;
}

export interface PendingInvitationPageInput {
  readonly now: Date;
  readonly cursor: CursorPayload | null;
  readonly limit: number;
}

const receivedInvitationColumns = {
  invitationId: invitations.id,
  projectId: invitations.projectId,
  projectSlug: projects.slug,
  projectName: projects.name,
  role: invitations.role,
  expiresAt: invitations.expiresAt,
  createdAt: invitations.createdAt,
  sortKey: INVITATION_SORT_KEY,
} as const;

export interface ReceivedInvitationPageRow {
  readonly invitationId: string;
  readonly projectId: string;
  readonly projectSlug: string;
  readonly projectName: string;
  readonly role: InviteRole;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly sortKey: string;
}

export interface ReceivedInvitationPageInput extends PendingInvitationPageInput {
  readonly emailNormalized: string;
}

export interface ReceivedInvitationPage {
  readonly rows: ReceivedInvitationPageRow[];
  readonly hasMore: boolean;
}

// 01 §5.1：收到的邀请以当前登录用户邮箱为界，跨项目排序按 expires_at 升序；仅 email 身份类型。
export async function listPendingReceivedInvitationPage(
  executor: Executor,
  input: ReceivedInvitationPageInput,
): Promise<ReceivedInvitationPage> {
  const rows = await executor
    .select(receivedInvitationColumns)
    .from(invitations)
    .innerJoin(projects, eq(projects.id, invitations.projectId))
    .where(
      and(
        eq(invitations.inviteeIdentityType, INVITE_IDENTITY_EMAIL),
        eq(invitations.normalizedValue, input.emailNormalized),
        pendingInvitationPredicate(input.now),
        input.cursor === null ? undefined : invitationCursorCondition(input.cursor),
      ),
    )
    .orderBy(asc(invitations.expiresAt), asc(invitations.id))
    .limit(input.limit + 1);
  return { rows: rows.slice(0, input.limit), hasMore: rows.length > input.limit };
}

export async function countPendingReceivedInvitations(
  executor: Executor,
  input: { readonly emailNormalized: string; readonly now: Date },
): Promise<number> {
  const rows = await executor
    .select({ total: count() })
    .from(invitations)
    .where(
      and(
        eq(invitations.inviteeIdentityType, INVITE_IDENTITY_EMAIL),
        eq(invitations.normalizedValue, input.emailNormalized),
        pendingInvitationPredicate(input.now),
      ),
    );
  return rows[0]?.total ?? 0;
}

const sentInvitationColumns = {
  invitationId: invitations.id,
  role: invitations.role,
  normalizedValue: invitations.normalizedValue,
  expiresAt: invitations.expiresAt,
  createdAt: invitations.createdAt,
  sortKey: INVITATION_SORT_KEY,
} as const;

export interface SentInvitationPageRow {
  readonly invitationId: string;
  readonly role: InviteRole;
  readonly normalizedValue: string;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly sortKey: string;
}

export interface SentInvitationPageInput extends PendingInvitationPageInput {
  readonly projectId: string;
}

export interface SentInvitationPage {
  readonly rows: SentInvitationPageRow[];
  readonly hasMore: boolean;
}

// 01 §5「待处理邀请（发出的）」：所有项目内查询必须带 project_id（01 §1）。
export async function listPendingSentInvitationPage(
  executor: Executor,
  input: SentInvitationPageInput,
): Promise<SentInvitationPage> {
  const rows = await executor
    .select(sentInvitationColumns)
    .from(invitations)
    .where(
      and(
        eq(invitations.projectId, input.projectId),
        pendingInvitationPredicate(input.now),
        input.cursor === null ? undefined : invitationCursorCondition(input.cursor),
      ),
    )
    .orderBy(asc(invitations.expiresAt), asc(invitations.id))
    .limit(input.limit + 1);
  return { rows: rows.slice(0, input.limit), hasMore: rows.length > input.limit };
}

export async function countPendingSentInvitations(
  executor: Executor,
  input: { readonly projectId: string; readonly now: Date },
): Promise<number> {
  const rows = await executor
    .select({ total: count() })
    .from(invitations)
    .where(and(eq(invitations.projectId, input.projectId), pendingInvitationPredicate(input.now)));
  return rows[0]?.total ?? 0;
}

export interface RedeemInvitationInput {
  readonly invitationId: string;
  readonly at: Date;
}

// 02 §7：兑换是一次性消费，谓词与撤销互斥；影响 0 行统一由 service 映射为 410 invite_invalid。
export async function redeemInvitation(
  transaction: Transaction,
  input: RedeemInvitationInput,
): Promise<number> {
  const rows = await transaction
    .update(invitations)
    .set({ usedAt: input.at })
    .where(
      and(
        eq(invitations.id, input.invitationId),
        isNull(invitations.usedAt),
        isNull(invitations.revokedAt),
        gt(invitations.expiresAt, input.at),
      ),
    )
    .returning({ id: invitations.id });
  return rows.length;
}
