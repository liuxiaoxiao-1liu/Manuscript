/**
 * 我的项目（01 §5.1 跨项目视图 = 自己参与的全部项目 + 各自角色；归档项目显示为只读条目）。
 *
 * 以登录用户为界，不受单个项目约束；未登录属于「入口」层问题，按 02 §11 返 401
 * `unauthenticated`（这是全项目里仅有的两处 401 之一，另一处是通知）。
 */
import type { ProjectRole } from "@contracts/enums";
import { actorOf, myProjectsView } from "@server/domain";
import type { ProjectSnapshot } from "@server/domain";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import type { MemberRow } from "@server/repositories";
import { listProjectsForUser } from "@server/repositories";

import { resolveExecutor, type ReadServiceDeps } from "./deps";
import type { MyProjectEntryView, MyProjectListResult } from "./dto";
import {
  buildProjectSnapshot,
  listActiveMemberRowsForProjects,
  listProjectRecords,
  sortRoles,
  type ProjectMemberRow,
} from "./read-store";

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

export async function listMyProjects(
  userId: string | null,
  deps: ReadServiceDeps = {},
): Promise<MyProjectListResult> {
  if (userId === null) {
    throw new HttpBoundaryError(ERROR_CODES.unauthenticated, {
      cause: { reason: "cross-project-view" },
    });
  }

  const executor = resolveExecutor(deps);
  const participations = await listProjectsForUser(executor, userId);
  const projectIds = participations.map((entry) => entry.projectId);
  const [records, memberRows] = await Promise.all([
    listProjectRecords(executor, projectIds),
    listActiveMemberRowsForProjects(executor, projectIds),
  ]);

  const rowsByProject = groupByProject(memberRows);
  const snapshots: ProjectSnapshot[] = records.map((record) =>
    buildProjectSnapshot(record, rowsByProject.get(record.id) ?? []),
  );
  const nameById = new Map(records.map((record) => [record.id, record.name]));

  // 角色求值与「归档即只读」都由领域层给出，服务层不重写一遍 01 §3 的单人特例。
  const items: MyProjectEntryView[] = myProjectsView(snapshots, actorOf(userId)).map((entry) => ({
    project_id: entry.projectId,
    slug: entry.slug,
    name: nameById.get(entry.projectId) ?? "",
    roles: sortRoles(entry.roles as readonly ProjectRole[]),
    archived: entry.archived,
    read_only: entry.readOnly,
  }));

  return { items, total: items.length };
}
