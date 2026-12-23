/**
 * MR 详情（01 §5 第 9 行、02 §10「项目内读：先算可见集合，不可见返 404」、03 §3）。
 *
 * 顺序固定：先裁决可见性，再投影字段。反过来写就会出现「先查出来再让前端隐藏」（02 §13）。
 */
import { actorOf, decideResourceAccess } from "@server/domain";
import { HttpBoundaryError, notVisible } from "@server/http";

import { resolveExecutor, type ReadServiceDeps } from "./deps";
import type { MergeRequestDetail } from "./dto";
import { toMergeRequestDetail } from "./mr-presenter";
import { loadMrById, loadProjectById } from "./read-store";

export async function getMrDetail(
  actorId: string | null,
  projectId: string,
  mrId: string,
  deps: ReadServiceDeps = {},
): Promise<MergeRequestDetail> {
  const executor = resolveExecutor(deps);
  // 01 §1：所有项目内查询必须带 project_id，跨项目 ID 一律按不存在处理。
  const project = await loadProjectById(executor, projectId);
  if (project === null) {
    throw notVisible();
  }

  const mr = await loadMrById(executor, mrId);
  if (mr === null || mr.row.projectId !== projectId) {
    throw notVisible();
  }

  const decision = decideResourceAccess({
    project: project.snapshot,
    actor: actorOf(actorId),
    resource: "mr_detail",
    mr: mr.snapshot,
  });
  if (!decision.visible) {
    throw new HttpBoundaryError(decision.code);
  }

  return toMergeRequestDetail(mr.snapshot, project.snapshot, actorId);
}
