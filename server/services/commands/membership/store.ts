/**
 * 成员命令缺失的数据原语。
 *
 * 本次改动边界不允许修改既有的 members / projects / mr-collaborators 仓储，
 * 因此把分支标记、协作者批量清理、OWNER 角色撤销、outbox 幂等标记查询收敛在这里。
 * 已登记为交付说明中的分层回写建议。
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";

import {
  branches,
  mergeRequestCollaborators,
  mergeRequests,
  notificationOutbox,
  projectMembers,
} from "@db/schema";
import type { MembershipBranch } from "@server/domain";
import { OWNER_ROLE } from "@server/repositories";
import type { Executor, Transaction } from "@server/repositories";

export interface OutboxMarkerRow {
  readonly id: string;
  readonly payload: Record<string, unknown>;
}

export async function findOutboxMarker(
  executor: Executor,
  opId: string,
): Promise<OutboxMarkerRow | null> {
  const rows = await executor
    .select({ id: notificationOutbox.id, payload: notificationOutbox.payload })
    .from(notificationOutbox)
    .where(eq(notificationOutbox.opId, opId))
    .limit(1);
  return rows[0] ?? null;
}

/** 02 §8：成员退出 / 移除时交给领域序列判断哪些分支需要标记。 */
export async function listBranchesForOwner(
  transaction: Transaction,
  input: { readonly projectId: string; readonly ownerId: string },
): Promise<readonly MembershipBranch[]> {
  const rows = await transaction
    .select({ id: branches.id, ownerId: branches.ownerId, abandoned: branches.abandonedMark })
    .from(branches)
    .where(and(eq(branches.projectId, input.projectId), eq(branches.ownerId, input.ownerId)))
    .orderBy(asc(branches.id));
  return rows;
}

export async function markBranchAbandoned(
  transaction: Transaction,
  input: { readonly branchId: string; readonly abandoned: boolean },
): Promise<number> {
  const rows = await transaction
    .update(branches)
    .set({ abandonedMark: input.abandoned })
    .where(and(eq(branches.id, input.branchId), eq(branches.abandonedMark, !input.abandoned)))
    .returning({ id: branches.id });
  return rows.length;
}

// 02 §8：成员移除 / 退出后其分支保留只读并标记「作者已离开」；01 §5.2 重新加入后清除。
export async function setBranchesAbandonedForOwner(
  transaction: Transaction,
  input: {
    readonly projectId: string;
    readonly ownerId: string;
    readonly abandoned: boolean;
  },
): Promise<number> {
  const rows = await transaction
    .update(branches)
    .set({ abandonedMark: input.abandoned })
    .where(
      and(
        eq(branches.projectId, input.projectId),
        eq(branches.ownerId, input.ownerId),
        eq(branches.abandonedMark, !input.abandoned),
      ),
    )
    .returning({ id: branches.id });
  return rows.length;
}

// 02 §3 T20：新主编的协作者身份必须被移除，作用域限定在本项目 MR 上。
export async function removeProjectCollaborationsForUser(
  transaction: Transaction,
  input: { readonly projectId: string; readonly userId: string },
): Promise<number> {
  const projectMrIds = transaction
    .select({ id: mergeRequests.id })
    .from(mergeRequests)
    .where(eq(mergeRequests.projectId, input.projectId));
  const rows = await transaction
    .delete(mergeRequestCollaborators)
    .where(
      and(
        eq(mergeRequestCollaborators.userId, input.userId),
        inArray(mergeRequestCollaborators.mrId, projectMrIds),
      ),
    )
    .returning({ mrId: mergeRequestCollaborators.mrId });
  return rows.length;
}

// 02 §3 T20：OWNER 原子转移 —— 撤销旧主编的 OWNER 角色，条件 UPDATE 影响行数必须为 1。
export async function revokeActiveOwnerRole(
  transaction: Transaction,
  input: { readonly projectId: string; readonly userId: string; readonly at: Date },
): Promise<number> {
  const rows = await transaction
    .update(projectMembers)
    .set({ removedAt: input.at })
    .where(
      and(
        eq(projectMembers.projectId, input.projectId),
        eq(projectMembers.userId, input.userId),
        eq(projectMembers.role, OWNER_ROLE),
        isNull(projectMembers.removedAt),
      ),
    )
    .returning({ userId: projectMembers.userId });
  return rows.length;
}
