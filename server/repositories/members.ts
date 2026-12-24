import { and, countDistinct, eq, isNull } from "drizzle-orm";

import type { ProjectRole } from "../../contracts/enums";
import { memberRemovalEvents, projectMembers, users } from "../../db/schema";
import { OWNER_ROLE } from "./contract-bindings";
import type { Executor, Transaction } from "./db-types";
import type { LockTracker } from "./lock-order";

const memberColumns = {
  userId: projectMembers.userId,
  role: projectMembers.role,
  joinedAt: projectMembers.joinedAt,
  removedAt: projectMembers.removedAt,
} as const;

export interface MemberRow {
  readonly userId: string;
  readonly role: ProjectRole;
  readonly joinedAt: Date;
  readonly removedAt: Date | null;
}

function activeMemberFilter(projectId: string) {
  return and(eq(projectMembers.projectId, projectId), isNull(projectMembers.removedAt));
}

// 01 §5.2：有效成员 = 未 removed 的成员行；一个用户可持多角色，所以行数 ≥ 人数。
export async function listActiveMemberRows(
  executor: Executor,
  projectId: string,
): Promise<MemberRow[]> {
  return executor
    .select(memberColumns)
    .from(projectMembers)
    .where(activeMemberFilter(projectId))
    .orderBy(projectMembers.joinedAt, projectMembers.userId, projectMembers.role);
}

export interface ActiveMemberRowWithName extends MemberRow {
  readonly displayName: string;
}

// 成员列表需要展示显示名：一次 JOIN users 取回，避免按成员逐条回查（07 §8.2）。
export async function listActiveMemberRowsWithNames(
  executor: Executor,
  projectId: string,
): Promise<ActiveMemberRowWithName[]> {
  return executor
    .select({ ...memberColumns, displayName: users.displayName })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(activeMemberFilter(projectId))
    .orderBy(projectMembers.joinedAt, projectMembers.userId, projectMembers.role);
}

// 01 §6 不变量 2 与 02 §3 T19/T21 都按「人数」判定，因此这里必须去重，
// 直接用 count(*) 会把多角色用户算成多人。
export async function countActiveMembers(executor: Executor, projectId: string): Promise<number> {
  const rows = await executor
    .select({ total: countDistinct(projectMembers.userId) })
    .from(projectMembers)
    .where(activeMemberFilter(projectId));
  return rows[0]?.total ?? 0;
}

export async function isActiveMember(
  executor: Executor,
  projectId: string,
  userId: string,
): Promise<boolean> {
  const rows = await executor
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .where(and(activeMemberFilter(projectId), eq(projectMembers.userId, userId)))
    .limit(1);
  return rows.length > 0;
}

export async function listOwnerUserIds(executor: Executor, projectId: string): Promise<string[]> {
  const rows = await executor
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .where(and(activeMemberFilter(projectId), eq(projectMembers.role, OWNER_ROLE)))
    .orderBy(projectMembers.userId);
  return rows.map((row) => row.userId);
}

export interface AddMemberRoleInput {
  readonly projectId: string;
  readonly userId: string;
  readonly role: ProjectRole;
}

// 02 §7：已是成员时只做角色并集，不重复建关系 —— 由唯一索引 + ON CONFLICT 保证，
// 返回 null 表示该角色关系已存在（本次没有新增行）。
export async function addMemberRole(
  transaction: Transaction,
  input: AddMemberRoleInput,
  tracker?: LockTracker,
): Promise<MemberRow | null> {
  tracker?.acquire("project");
  const rows = await transaction
    .insert(projectMembers)
    .values({ projectId: input.projectId, userId: input.userId, role: input.role })
    .onConflictDoNothing({
      target: [projectMembers.projectId, projectMembers.userId, projectMembers.role],
    })
    .returning(memberColumns);
  return rows[0] ?? null;
}

// 成员移除写的是时间戳而不是删行（01 §5.2 被移除者历史保留），条件里带 removed_at IS NULL，
// 返回影响行数供 service 判定是否真的发生了一次移除。
export async function markMemberRemoved(
  transaction: Transaction,
  input: { readonly projectId: string; readonly userId: string; readonly removedAt?: Date },
  tracker?: LockTracker,
): Promise<number> {
  tracker?.acquire("project");
  const rows = await transaction
    .update(projectMembers)
    .set({ removedAt: input.removedAt ?? new Date() })
    .where(
      and(
        eq(projectMembers.projectId, input.projectId),
        eq(projectMembers.userId, input.userId),
        isNull(projectMembers.removedAt),
      ),
    )
    .returning({ userId: projectMembers.userId });
  return rows.length;
}

export interface InsertMemberRemovalEventInput {
  readonly id: string;
  readonly projectId: string;
  readonly userId: string;
  readonly removedAt: Date;
  readonly createdAt: Date;
}

// 02 §10：每次解除写入独立事件，重新加入清 removed_at 时不清历史事件，保证通知隐藏边界不丢失。
export async function insertMemberRemovalEvent(
  transaction: Transaction,
  input: InsertMemberRemovalEventInput,
): Promise<void> {
  await transaction.insert(memberRemovalEvents).values(input);
}

// 01 §5.2 + 02 §7：重新加入按「角色并集」处理，唯一索引 (project_id, user_id, role) 决定
// 只能把既有行的 removed_at 清掉，而不是新建关系；按角色清理，避免一次性复活全部历史角色。
export async function clearMemberRemovalMark(
  transaction: Transaction,
  input: { readonly projectId: string; readonly userId: string; readonly role: ProjectRole },
): Promise<number> {
  const rows = await transaction
    .update(projectMembers)
    .set({ removedAt: null })
    .where(
      and(
        eq(projectMembers.projectId, input.projectId),
        eq(projectMembers.userId, input.userId),
        eq(projectMembers.role, input.role),
      ),
    )
    .returning({ userId: projectMembers.userId });
  return rows.length;
}
