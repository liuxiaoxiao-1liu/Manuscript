/**
 * MR 列表的可见集合 SQL 下推（02 §10「可见集合作为查询条件下推，不允许内存过滤；
 * 先过滤再分页」、02 §13 反面清单「先分页再过滤」）。
 *
 * 可见集合的作用域来自领域层的 `mrVisibilityScope`（01 §5 第 8 行），本文件只负责把
 * 结构化作用域翻译成 WHERE 条件，不重新解释权限语义。
 */
import { and, count, desc, eq, or, sql, type SQL } from "drizzle-orm";

import { mergeRequestCollaborators, mergeRequests } from "@db/schema";
import type { MrVisibilityScope } from "@server/domain";
import type { CursorPayload } from "@server/http";
import type { Executor } from "@server/repositories";

export interface MrPageRow {
  readonly id: string;
  readonly projectId: string;
  readonly authorId: string;
  readonly assigneeId: string | null;
  readonly branchId: string;
  readonly status: MergeRequestRow["status"];
  readonly roundNumber: number;
  readonly approvedBaseToken: string | null;
  readonly wasSelfReview: boolean;
  readonly closeReason: MergeRequestRow["closeReason"];
  readonly mergeSnapshot: Record<string, unknown> | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly sortKey: string;
}

type MergeRequestRow = typeof mergeRequests.$inferSelect;

/**
 * 游标排序键取微秒精度：`timestamptz` 到 JS `Date` 只有毫秒，直接用毫秒充当游标会在
 * 同一毫秒内多行时漏项或重复。把库里同一精度的字符串回传，翻页才算真正无缝隙。
 */
const MR_SORT_KEY = sql<string>`to_char(${mergeRequests.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const mrPageColumns = {
  id: mergeRequests.id,
  projectId: mergeRequests.projectId,
  authorId: mergeRequests.authorId,
  assigneeId: mergeRequests.assigneeId,
  branchId: mergeRequests.branchId,
  status: mergeRequests.status,
  roundNumber: mergeRequests.roundNumber,
  approvedBaseToken: mergeRequests.approvedBaseToken,
  wasSelfReview: mergeRequests.wasSelfReview,
  closeReason: mergeRequests.closeReason,
  mergeSnapshot: mergeRequests.mergeSnapshot,
  createdAt: mergeRequests.createdAt,
  updatedAt: mergeRequests.updatedAt,
  sortKey: MR_SORT_KEY,
} as const;

function collaboratorExists(userId: string): SQL {
  return sql`exists (
    select 1 from ${mergeRequestCollaborators}
    where ${mergeRequestCollaborators.mrId} = ${mergeRequests.id}
      and ${mergeRequestCollaborators.userId} = ${userId}
  )`;
}

export function mrScopeCondition(scope: MrVisibilityScope): SQL | undefined {
  if (scope.kind === "all") {
    return undefined;
  }
  if (scope.kind === "none") {
    return sql`false`;
  }
  const parts: SQL[] = [];
  if (scope.relations.includes("author")) {
    parts.push(eq(mergeRequests.authorId, scope.userId));
  }
  if (scope.relations.includes("assignee")) {
    parts.push(eq(mergeRequests.assigneeId, scope.userId));
  }
  if (scope.relations.includes("collaborator")) {
    parts.push(collaboratorExists(scope.userId));
  }
  return or(...parts) ?? sql`false`;
}

function cursorCondition(cursor: CursorPayload): SQL {
  return sql`(${mergeRequests.createdAt}, ${mergeRequests.id}) < (${cursor.sortKey}::timestamptz, ${cursor.id}::text)`;
}

export interface MrPageInput {
  readonly projectId: string;
  readonly scope: MrVisibilityScope;
  readonly cursor: CursorPayload | null;
  readonly limit: number;
}

export interface MrPage {
  readonly rows: MrPageRow[];
  readonly hasMore: boolean;
}

/** 先按可见集合过滤，再按 (sort_key, id) 倒序取一页；多取一行用于判断是否还有下一页。 */
export async function listVisibleMergeRequestPage(
  executor: Executor,
  input: MrPageInput,
): Promise<MrPage> {
  const conditions = [
    eq(mergeRequests.projectId, input.projectId),
    mrScopeCondition(input.scope),
    input.cursor === null ? undefined : cursorCondition(input.cursor),
  ];
  const rows = await executor
    .select(mrPageColumns)
    .from(mergeRequests)
    .where(and(...conditions))
    .orderBy(desc(mergeRequests.createdAt), desc(mergeRequests.id))
    .limit(input.limit + 1);

  const pageRows = rows.slice(0, input.limit);
  return { rows: pageRows, hasMore: rows.length > input.limit };
}

/** `total` 按可见集合计算（02 §10），与列表同一组条件。 */
export async function countVisibleMergeRequests(
  executor: Executor,
  input: Pick<MrPageInput, "projectId" | "scope">,
): Promise<number> {
  const rows = await executor
    .select({ total: count() })
    .from(mergeRequests)
    .where(and(eq(mergeRequests.projectId, input.projectId), mrScopeCondition(input.scope)));
  return rows[0]?.total ?? 0;
}
