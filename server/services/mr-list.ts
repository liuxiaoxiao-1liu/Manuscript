/**
 * MR 列表（01 §5 第 8 行、02 §10、03 §5）。
 *
 * 三条硬约束：
 * 1. 可见集合先下推成 SQL 条件，再分页——不是先分页再过滤（02 §13 反面清单）；
 * 2. `total` 与列表同源，等于可见集合基数；
 * 3. 翻页必须带首次下发的 `snapshot_token`，签名与有效期都校验。
 */
import { actorOf, decideResourceAccess, mrVisibilityScope } from "@server/domain";
import {
  HttpBoundaryError,
  createCursorCodec,
  createListEnvelope,
  type CursorPayload,
  notVisible,
} from "@server/http";

import { resolveExecutor, resolveNow, resolveSecret, type ReadServiceDeps } from "./deps";
import type { MergeRequestListResult } from "./dto";
import { requireStringSortKey, resolvePageQuery, type PageQuery } from "./list-query";
import { toMergeRequestListItem } from "./mr-presenter";
import { countVisibleMergeRequests, listVisibleMergeRequestPage } from "./mr-page";
import { loadProjectById, toMrSnapshots } from "./read-store";

/**
 * 游标只承载 `(sort_key, id)`，不含任何被禁字段（02 §9 对受限视图的要求同样适用）。
 * 排序键是微秒精度的 UTC 串，和 `mr-page.ts` 里的 SELECT 表达式一致。
 */
function toCursor(payload: CursorPayload): CursorPayload {
  return { sortKey: requireStringSortKey(payload), id: payload.id };
}

async function authorizeMrList(
  executor: ReturnType<typeof resolveExecutor>,
  actorId: string | null,
  projectId: string,
) {
  const project = await loadProjectById(executor, projectId);
  if (project === null) {
    throw notVisible();
  }
  const actor = actorOf(actorId);
  const access = decideResourceAccess({
    project: project.snapshot,
    actor,
    resource: "mr_list",
  });
  if (!access.visible) {
    throw new HttpBoundaryError(access.code);
  }
  const scope = mrVisibilityScope(project.snapshot, actor);
  // 矩阵已挡住未登录与非成员，这里再挡一次是因为作用域需要 userId 才能下推。
  if (scope.kind === "none" || actorId === null) {
    throw notVisible();
  }
  return { project, actorId, scope };
}

export async function listMergeRequests(
  actorId: string | null,
  projectId: string,
  query: PageQuery = {},
  deps: ReadServiceDeps = {},
): Promise<MergeRequestListResult> {
  const executor = resolveExecutor(deps);
  const secret = resolveSecret(deps);
  const {
    project,
    actorId: authorizedActorId,
    scope,
  } = await authorizeMrList(executor, actorId, projectId);
  const page = resolvePageQuery(query, {
    scope: `mr_list:${projectId}`,
    userId: authorizedActorId,
    secret,
    now: resolveNow(deps),
  });
  const cursor = page.cursor === null ? null : toCursor(page.cursor);
  const [result, total] = await Promise.all([
    listVisibleMergeRequestPage(executor, { projectId, scope, cursor, limit: page.pageSize }),
    countVisibleMergeRequests(executor, { projectId, scope }),
  ]);
  const snapshots = await toMrSnapshots(executor, result.rows);
  const items = snapshots.map((mr) =>
    toMergeRequestListItem(mr, project.snapshot, authorizedActorId),
  );
  const lastRow = result.rows.at(-1);
  const nextCursor =
    result.hasMore && lastRow !== undefined
      ? createCursorCodec(secret).encode({ sortKey: lastRow.sortKey, id: lastRow.id })
      : null;
  return createListEnvelope({ items, total, nextCursor, snapshotToken: page.snapshotToken });
}
