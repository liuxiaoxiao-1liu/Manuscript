/**
 * 冲突面板双视图读取（01 §5 第 14 行、02 §9、02 §2.1.7、§2.1.8、05 §3 #6）。
 * 投影见 conflicts-projection，快照装载见 conflicts-snapshots；本文件只做鉴权与装配。
 */
import { actorOf, conflictPanelScope, decideResourceAccess } from "@server/domain";
import { HttpBoundaryError, notVisible } from "@server/http";
import { APPROVED_CONFLICTED } from "@server/repositories";
import type { Executor } from "@server/repositories";

import type { AuthorConflictPanel, OwnerConflictPanel } from "./conflicts-projection";
import { projectAuthorConflictPanel, projectOwnerConflictPanel } from "./conflicts-projection";
import type { SnapshotTripleInput } from "./conflicts-snapshots";
import {
  loadAuthorMainHistory,
  loadOwnerMainHistory,
  loadSnapshotTriple,
} from "./conflicts-snapshots";
import { resolveExecutor, type ReadServiceDeps } from "./deps";
import { loadMrById, loadProjectById } from "./read-store";
import type { MrReadModel, ProjectReadModel } from "./read-store";

export {
  AUTHOR_RESTRICTED_FORBIDDEN_KEYS,
  findForbiddenKeysDeep,
  projectAuthorConflictPanel,
  projectOwnerConflictPanel,
} from "./conflicts-projection";
export type {
  AuthorConflictPanel,
  AuthorConflictSegment,
  AuthorMainHistoryEntry,
  OwnerConflictPanel,
  OwnerConflictSegment,
  OwnerMainHistoryEntry,
  OwnerOtherConflict,
  OwnerSegmentOwner,
} from "./conflicts-projection";

async function loadProjectAndMr(
  executor: Executor,
  projectId: string,
  mrId: string,
): Promise<{ readonly project: ProjectReadModel; readonly mr: MrReadModel }> {
  const project = await loadProjectById(executor, projectId);
  if (project === null) {
    throw notVisible();
  }
  const mr = await loadMrById(executor, mrId);
  // 01 §1：项目内查询必须带 project_id，跨项目 ID 一律按不存在处理。
  if (mr === null || mr.row.projectId !== projectId) {
    throw notVisible();
  }
  return { project, mr };
}

function authorizeOwnerPanel(
  project: ProjectReadModel,
  mr: MrReadModel,
  actorId: string | null,
): void {
  const actor = actorOf(actorId);
  if (conflictPanelScope(project.snapshot, actor).kind !== "all") {
    throw notVisible();
  }
  const decision = decideResourceAccess({
    project: project.snapshot,
    actor,
    resource: "conflict_panel",
    mr: mr.snapshot,
  });
  if (!decision.visible) {
    throw new HttpBoundaryError(decision.code);
  }
  if (decision.projection !== "full" || !decision.identities.includes("owner")) {
    throw notVisible();
  }
}

function authorizeAuthorPanel(
  project: ProjectReadModel,
  mr: MrReadModel,
  actorId: string | null,
): void {
  if (actorId === null || mr.snapshot.authorId !== actorId) {
    throw notVisible();
  }
  const decision = decideResourceAccess({
    project: project.snapshot,
    actor: actorOf(actorId),
    resource: "conflict_panel",
    mr: mr.snapshot,
  });
  if (!decision.visible) {
    throw new HttpBoundaryError(decision.code);
  }
}

function requireConflicted(mr: MrReadModel): void {
  // 03 §2：只有 approved_conflicted 有冲突面板入口，其他状态按资源不存在处理。
  if (mr.snapshot.status !== APPROVED_CONFLICTED) {
    throw notVisible();
  }
}

const tripleInputOf = (project: ProjectReadModel, mr: MrReadModel): SnapshotTripleInput => ({
  projectId: project.snapshot.projectId,
  mrId: mr.snapshot.id,
  roundNumber: mr.snapshot.roundNumber,
  currentSeq: project.snapshot.mainRevisionSeq,
  approvedBaseToken: mr.snapshot.approvedBaseToken,
  branchId: mr.snapshot.branchId,
});

export async function getConflictPanelForOwner(
  actorId: string | null,
  projectId: string,
  mrId: string,
  deps: ReadServiceDeps = {},
): Promise<OwnerConflictPanel> {
  const executor = resolveExecutor(deps);
  const { project, mr } = await loadProjectAndMr(executor, projectId, mrId);
  authorizeOwnerPanel(project, mr, actorId);
  requireConflicted(mr);
  const [triple, mainHistory] = await Promise.all([
    loadSnapshotTriple(executor, tripleInputOf(project, mr)),
    loadOwnerMainHistory(executor, projectId),
  ]);
  // 02 §9 未定义的竞争/队列/归属规则按最小实现返回空值，已在交付说明登记为文档待定。
  return projectOwnerConflictPanel({
    triple,
    mainHistory,
    competing_mr_ids: [],
    queue_position: null,
    other_conflicts: [],
    segment_owners: [],
  });
}

export async function getConflictPanelForAuthor(
  actorId: string | null,
  projectId: string,
  mrId: string,
  deps: ReadServiceDeps = {},
): Promise<AuthorConflictPanel> {
  const executor = resolveExecutor(deps);
  const { project, mr } = await loadProjectAndMr(executor, projectId, mrId);
  authorizeAuthorPanel(project, mr, actorId);
  requireConflicted(mr);
  const [triple, mainHistory] = await Promise.all([
    loadSnapshotTriple(executor, tripleInputOf(project, mr)),
    loadAuthorMainHistory(executor, projectId),
  ]);
  return projectAuthorConflictPanel({ triple, mainHistory });
}
