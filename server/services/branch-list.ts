/**
 * 分支列表（01 §5 第 5 行、02 §10 第 4 条、02 §11.1）。
 *
 * 与 MR 列表同样的三条硬约束：可见集合先下推成 SQL 条件再分页；`total` 与列表同源；
 * 翻页必须带首次下发的 `snapshot_token`。`latest_mr` 只从当前请求方可见的 MR 中取，
 * 不泄露他人 MR 的存在性（02 §10 第 4 条）。
 */
import { and, count, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";

import { branches, mergeRequests, users } from "@db/schema";
import {
  actorOf,
  branchVisibilityScope,
  decideResourceAccess,
  mrVisibilityScope,
} from "@server/domain";
import type { BranchVisibilityScope, MrVisibilityScope } from "@server/domain";
import {
  HttpBoundaryError,
  createCursorCodec,
  createListEnvelope,
  notVisible,
  type CursorPayload,
} from "@server/http";

import { isBranchWritable } from "./branches";
import { resolveExecutor, resolveNow, resolveSecret, type ReadServiceDeps } from "./deps";
import type { BranchLatestMr, BranchListItem, BranchListResult } from "./dto";
import { requireStringSortKey, resolvePageQuery, type PageQuery } from "./list-query";
import { loadProjectById } from "./read-store";
import type { ProjectReadModel } from "./read-store";

const BRANCH_SORT_KEY = sql<string>`to_char(${branches.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const branchPageColumns = {
  id: branches.id,
  name: branches.name,
  ownerId: branches.ownerId,
  abandonedMark: branches.abandonedMark,
  createdAt: branches.createdAt,
  sortKey: BRANCH_SORT_KEY,
} as const;

const rankedMrColumns = {
  id: mergeRequests.id,
  branchId: mergeRequests.branchId,
  status: mergeRequests.status,
  roundNumber: mergeRequests.roundNumber,
  rank: sql<number>`row_number() over (
    partition by ${mergeRequests.branchId}
    order by ${mergeRequests.createdAt} desc, ${mergeRequests.id} desc
  )`.as("rank"),
} as const;

/** 01 §5 分支列表行：作者看自己 + 协作，审稿人看被指派 MR 对应的分支，主编看全部。 */
function branchScopeCondition(scope: BranchVisibilityScope): SQL | undefined {
  if (scope.kind === "all") {
    return undefined;
  }
  if (scope.kind === "none") {
    return sql`false`;
  }
  const parts: SQL[] = [];
  if (scope.relations.includes("owner")) {
    parts.push(eq(branches.ownerId, scope.userId));
  }
  if (scope.relations.includes("collaborator")) {
    parts.push(sql`exists (
      select 1 from ${mergeRequests}
      where ${mergeRequests.branchId} = ${branches.id}
        and ${mergeRequests.projectId} = ${branches.projectId}
        and exists (
          select 1 from merge_request_collaborators
          where merge_request_collaborators.mr_id = ${mergeRequests.id}
            and merge_request_collaborators.user_id = ${scope.userId}
        )
    )`);
  }
  if (scope.relations.includes("assignee")) {
    parts.push(sql`exists (
      select 1 from ${mergeRequests}
      where ${mergeRequests.branchId} = ${branches.id}
        and ${mergeRequests.projectId} = ${branches.projectId}
        and ${mergeRequests.assigneeId} = ${scope.userId}
    )`);
  }
  return or(...parts) ?? sql`false`;
}

function cursorCondition(cursor: CursorPayload): SQL {
  return sql`(${branches.createdAt}, ${branches.id}) < (${cursor.sortKey}::timestamptz, ${cursor.id}::text)`;
}

function mrScopeCondition(scope: MrVisibilityScope): SQL | undefined {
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
    parts.push(sql`exists (
      select 1 from merge_request_collaborators
      where merge_request_collaborators.mr_id = ${mergeRequests.id}
        and merge_request_collaborators.user_id = ${scope.userId}
    )`);
  }
  return or(...parts) ?? sql`false`;
}

interface AuthorizedBranchList {
  readonly project: ProjectReadModel;
  readonly actorId: string;
  readonly scope: BranchVisibilityScope;
}

async function authorizeBranchList(
  executor: ReturnType<typeof resolveExecutor>,
  projectId: string,
  actorId: string | null,
): Promise<AuthorizedBranchList> {
  const project = await loadProjectById(executor, projectId);
  if (project === null) {
    throw notVisible();
  }
  const actor = actorOf(actorId);
  const decision = decideResourceAccess({
    project: project.snapshot,
    actor,
    resource: "branch_list",
  });
  if (!decision.visible) {
    throw new HttpBoundaryError(decision.code);
  }
  const scope = branchVisibilityScope(project.snapshot, actor);
  if (scope.kind === "none" || actorId === null) {
    throw notVisible();
  }
  return { project, actorId, scope };
}

async function loadBranchPage(
  executor: ReturnType<typeof resolveExecutor>,
  projectId: string,
  scope: BranchVisibilityScope,
  page: { readonly pageSize: number; readonly cursor: CursorPayload | null },
) {
  const cursor =
    page.cursor === null
      ? null
      : { sortKey: requireStringSortKey(page.cursor), id: page.cursor.id };
  const conditions = [
    eq(branches.projectId, projectId),
    branchScopeCondition(scope),
    cursor === null ? undefined : cursorCondition(cursor),
  ];
  const [rows, totalRows] = await Promise.all([
    executor
      .select(branchPageColumns)
      .from(branches)
      .where(and(...conditions))
      .orderBy(desc(branches.createdAt), desc(branches.id))
      .limit(page.pageSize + 1),
    executor
      .select({ total: count() })
      .from(branches)
      .where(and(eq(branches.projectId, projectId), branchScopeCondition(scope))),
  ]);
  return { rows, total: totalRows[0]?.total ?? 0 };
}

async function loadLatestMrs(
  executor: ReturnType<typeof resolveExecutor>,
  projectId: string,
  branchIds: readonly string[],
  mrScope: MrVisibilityScope,
): Promise<Map<string, BranchLatestMr>> {
  if (branchIds.length === 0) {
    return new Map();
  }
  const ranked = executor
    .select(rankedMrColumns)
    .from(mergeRequests)
    .where(
      and(
        eq(mergeRequests.projectId, projectId),
        inArray(mergeRequests.branchId, [...branchIds]),
        mrScopeCondition(mrScope),
      ),
    )
    .as("ranked_mrs");
  const rows = await executor
    .select({
      id: ranked.id,
      branchId: ranked.branchId,
      status: ranked.status,
      roundNumber: ranked.roundNumber,
    })
    .from(ranked)
    .where(eq(ranked.rank, 1));
  return new Map(
    rows.map((row) => [
      row.branchId,
      { mr_id: row.id, status: row.status, round_number: row.roundNumber },
    ]),
  );
}

async function loadOwnerNames(
  executor: ReturnType<typeof resolveExecutor>,
  ownerIds: readonly string[],
): Promise<Map<string, string>> {
  if (ownerIds.length === 0) {
    return new Map();
  }
  const rows = await executor
    .select({ id: users.id, displayName: users.displayName })
    .from(users)
    .where(inArray(users.id, [...ownerIds]));
  return new Map(rows.map((row) => [row.id, row.displayName]));
}

export async function listBranches(
  actorId: string | null,
  projectId: string,
  query: PageQuery = {},
  deps: ReadServiceDeps = {},
): Promise<BranchListResult> {
  const executor = resolveExecutor(deps);
  const secret = resolveSecret(deps);
  const {
    project,
    scope,
    actorId: authorizedActorId,
  } = await authorizeBranchList(executor, projectId, actorId);
  const page = resolvePageQuery(query, {
    scope: `branch_list:${projectId}`,
    userId: authorizedActorId,
    secret,
    now: resolveNow(deps),
  });
  const { rows, total } = await loadBranchPage(executor, projectId, scope, page);
  const pageRows = rows.slice(0, page.pageSize);
  const branchIds = pageRows.map((row) => row.id);
  const ownerIds = [...new Set(pageRows.map((row) => row.ownerId))];
  const [ownerName, latestByBranch] = await Promise.all([
    loadOwnerNames(executor, ownerIds),
    loadLatestMrs(
      executor,
      projectId,
      branchIds,
      mrVisibilityScope(project.snapshot, actorOf(authorizedActorId)),
    ),
  ]);
  const items: BranchListItem[] = pageRows.map((row) => ({
    branch_id: row.id,
    name: row.name,
    owner_id: row.ownerId,
    owner_display_name: ownerName.get(row.ownerId) ?? "",
    abandoned_mark: row.abandonedMark,
    writable: isBranchWritable(authorizedActorId, row.ownerId, project.snapshot.archived),
    latest_mr: latestByBranch.get(row.id) ?? null,
    created_at: row.createdAt.toISOString(),
  }));
  const lastRow = pageRows.at(-1);
  const nextCursor =
    rows.length > page.pageSize && lastRow !== undefined
      ? createCursorCodec(secret).encode({ sortKey: lastRow.sortKey, id: lastRow.id })
      : null;
  return createListEnvelope({ items, total, nextCursor, snapshotToken: page.snapshotToken });
}
