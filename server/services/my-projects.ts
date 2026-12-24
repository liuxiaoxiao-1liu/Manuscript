/**
 * 我的项目（01 §5.1 跨项目视图 = 自己参与的全部项目 + 各自角色；归档项目显示为只读条目）。
 *
 * 以登录用户为界，不受单个项目约束；未登录属于「入口」层问题，按 02 §11 返 401
 * `unauthenticated`（这是全项目里仅有的两处 401 之一，另一处是通知）。
 * 可见集合在 SQL 内下推并游标分页（02 §10），只为当前页装配领域快照。
 */
import type { ProjectRole } from "@contracts/enums";
import { actorOf, myProjectsView } from "@server/domain";
import type { ProjectSnapshot } from "@server/domain";
import {
  ERROR_CODES,
  HttpBoundaryError,
  createCursorCodec,
  createListEnvelope,
  type CursorPayload,
  type ListEnvelope,
} from "@server/http";
import type { Executor, MemberRow, MemberProjectPageRow } from "@server/repositories";
import { listProjectsForUserPage } from "@server/repositories";

import { resolveExecutor, resolveNow, resolveSecret, type ReadServiceDeps } from "./deps";
import type { MyProjectEntryView } from "./dto";
import { requireStringSortKey, resolvePageQuery, type PageQuery } from "./list-query";
import {
  buildProjectSnapshot,
  listActiveMemberRowsForProjects,
  listProjectRecords,
  sortRoles,
  type ProjectMemberRow,
} from "./read-store";

const MY_PROJECTS_SCOPE = "my_projects";

function groupByProject(rows: readonly ProjectMemberRow[]): Map<string, MemberRow[]> {
  const grouped = new Map<string, MemberRow[]>();
  for (const row of rows) {
    const bucket = grouped.get(row.projectId);
    if (bucket === undefined) {
      grouped.set(row.projectId, [row]);
      continue;
    }
    bucket.push(row);
  }
  return grouped;
}

async function loadPageSnapshots(
  executor: Executor,
  pageRows: readonly MemberProjectPageRow[],
): Promise<ProjectSnapshot[]> {
  const projectIds = pageRows.map((row) => row.projectId);
  const [records, memberRows] = await Promise.all([
    listProjectRecords(executor, projectIds),
    listActiveMemberRowsForProjects(executor, projectIds),
  ]);
  const recordById = new Map(records.map((record) => [record.id, record]));
  const rowsByProject = groupByProject(memberRows);
  const snapshots: ProjectSnapshot[] = [];
  for (const row of pageRows) {
    const record = recordById.get(row.projectId);
    if (record !== undefined) {
      snapshots.push(buildProjectSnapshot(record, rowsByProject.get(row.projectId) ?? []));
    }
  }
  return snapshots;
}

function toEntries(
  snapshots: readonly ProjectSnapshot[],
  pageRows: readonly MemberProjectPageRow[],
  userId: string,
): MyProjectEntryView[] {
  const nameById = new Map(pageRows.map((row) => [row.projectId, row.name]));
  // 角色求值与「归档即只读」都由领域层给出，服务层不重写一遍 01 §3 的单人特例。
  return myProjectsView(snapshots, actorOf(userId)).map((entry) => ({
    project_id: entry.projectId,
    slug: entry.slug,
    name: nameById.get(entry.projectId) ?? "",
    roles: sortRoles(entry.roles as readonly ProjectRole[]),
    archived: entry.archived,
    read_only: entry.readOnly,
  }));
}

export async function listMyProjects(
  userId: string | null,
  query: PageQuery = {},
  deps: ReadServiceDeps = {},
): Promise<ListEnvelope<MyProjectEntryView>> {
  if (userId === null) {
    throw new HttpBoundaryError(ERROR_CODES.unauthenticated, {
      cause: { reason: "cross-project-view" },
    });
  }
  const executor = resolveExecutor(deps);
  const secret = resolveSecret(deps);
  const page = resolvePageQuery(query, {
    scope: MY_PROJECTS_SCOPE,
    userId,
    secret,
    now: resolveNow(deps),
  });
  const cursor: CursorPayload | null = page.cursor;
  const memberPage = await listProjectsForUserPage(executor, userId, {
    limit: page.pageSize + 1,
    cursor: cursor === null ? null : { sortKey: requireStringSortKey(cursor), id: cursor.id },
  });
  const pageRows = memberPage.rows.slice(0, page.pageSize);
  const snapshots = await loadPageSnapshots(executor, pageRows);
  const items = toEntries(snapshots, pageRows, userId);
  const lastRow = pageRows.at(-1);
  const nextCursor =
    memberPage.rows.length > page.pageSize && lastRow !== undefined
      ? createCursorCodec(secret).encode({ sortKey: lastRow.sortKey, id: lastRow.projectId })
      : null;
  return createListEnvelope({
    items,
    total: memberPage.total,
    nextCursor,
    snapshotToken: page.snapshotToken,
  });
}
