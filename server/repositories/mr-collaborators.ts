import { and, asc, eq } from "drizzle-orm";

import { mergeRequestCollaborators } from "../../db/schema";
import type { Executor, Transaction } from "./db-types";

// 01 §3：协作是 MR 级关系，不占用四角色列；上限 3 由校验层保证，仓储只落关系本身。
export async function listCollaboratorIds(executor: Executor, mrId: string): Promise<string[]> {
  const rows = await executor
    .select({ userId: mergeRequestCollaborators.userId })
    .from(mergeRequestCollaborators)
    .where(eq(mergeRequestCollaborators.mrId, mrId))
    .orderBy(asc(mergeRequestCollaborators.createdAt), asc(mergeRequestCollaborators.userId));
  return rows.map((row) => row.userId);
}

// 唯一索引 (mr_id, user_id) 让重复添加幂等：返回 false 表示关系已存在。
export async function addCollaborator(
  transaction: Transaction,
  input: { readonly mrId: string; readonly userId: string },
): Promise<boolean> {
  const rows = await transaction
    .insert(mergeRequestCollaborators)
    .values({ mrId: input.mrId, userId: input.userId })
    .onConflictDoNothing({
      target: [mergeRequestCollaborators.mrId, mergeRequestCollaborators.userId],
    })
    .returning({ userId: mergeRequestCollaborators.userId });
  return rows.length > 0;
}

export async function removeCollaborator(
  transaction: Transaction,
  input: { readonly mrId: string; readonly userId: string },
): Promise<number> {
  const rows = await transaction
    .delete(mergeRequestCollaborators)
    .where(
      and(
        eq(mergeRequestCollaborators.mrId, input.mrId),
        eq(mergeRequestCollaborators.userId, input.userId),
      ),
    )
    .returning({ userId: mergeRequestCollaborators.userId });
  return rows.length;
}
