/**
 * 分支详情读取（01 §5 分支内容行、02 §10「项目内读：先算可见集合」、02 §11）。
 *
 * 可见性统一交给领域裁决器的 `branch_content` 规则：主编全部、作者自己 + 协作、
 * 审稿人仅被指派；不可见一律 404，归档可见者 410（01 §8、02 §8）。
 */
import { and, asc, eq } from "drizzle-orm";

import { branches, mergeRequests } from "@db/schema";
import { actorOf, decideResourceAccess } from "@server/domain";
import type { BranchSnapshot } from "@server/domain";
import { HttpBoundaryError, notVisible } from "@server/http";
import { BRANCH_COMMIT_SOURCE, getLatestBranchCommit, listBySource } from "@server/repositories";
import type { ParagraphVersionRow } from "@server/repositories";

import { resolveExecutor, type ReadServiceDeps } from "./deps";
import { listCollaboratorIdsByMr, loadProjectById, toMrSnapshot } from "./read-store";

export interface BranchParagraph {
  readonly paragraph_id: string;
  readonly position: number;
  readonly content: string;
}

export interface BranchDetail {
  readonly id: string;
  readonly name: string;
  readonly owner_id: string;
  /** 02 §8：所有者离开后置标记。 */
  readonly abandoned_mark: boolean;
  /** 01 §3 分支归属优先：只有分支所有者可写，归档项目不可写。 */
  readonly writable: boolean;
  readonly paragraphs: readonly BranchParagraph[];
}

/**
 * 02 §2.1.4：渲染顺序只由 `position` 决定；02 §2.1.6：tombstone 行占位但不对外输出。
 * 投影键集只留白名单三键，避免把 `is_tombstone` / `content_hash` / `source_id` 漏出去（05 §3.2 C3）。
 */
export function projectBranchParagraphs(rows: readonly ParagraphVersionRow[]): BranchParagraph[] {
  return rows
    .filter((row) => !row.isTombstone)
    .sort((left, right) => left.position - right.position)
    .map((row) => ({
      paragraph_id: row.paragraphId,
      position: row.position,
      content: row.content,
    }));
}

export function isBranchWritable(
  actorId: string | null,
  ownerId: string,
  archived: boolean,
): boolean {
  return actorId !== null && actorId === ownerId && !archived;
}

const branchColumns = {
  id: branches.id,
  projectId: branches.projectId,
  ownerId: branches.ownerId,
  name: branches.name,
  abandonedMark: branches.abandonedMark,
} as const;

// 07 §8.2：按分支批量取关联 MR，避免为每条 MR 回查（本模块只读，不改动仓储原语）。
const branchMrColumns = {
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
} as const;

async function loadBranchForProject(
  executor: ReturnType<typeof resolveExecutor>,
  projectId: string,
  branchId: string,
) {
  const branchRows = await executor
    .select(branchColumns)
    .from(branches)
    .where(eq(branches.id, branchId))
    .limit(1);
  const branch = branchRows[0];
  // 01 §1：所有项目内查询必须带 project_id，跨项目 ID 一律按不存在处理。
  if (branch === undefined || branch.projectId !== projectId) {
    throw notVisible();
  }
  return branch;
}

async function loadRelatedMrs(
  executor: ReturnType<typeof resolveExecutor>,
  projectId: string,
  branch: { readonly id: string; readonly ownerId: string; readonly abandonedMark: boolean },
) {
  const mrRows = await executor
    .select(branchMrColumns)
    .from(mergeRequests)
    .where(and(eq(mergeRequests.projectId, projectId), eq(mergeRequests.branchId, branch.id)))
    .orderBy(asc(mergeRequests.createdAt), asc(mergeRequests.id));
  const collaborators = await listCollaboratorIdsByMr(
    executor,
    mrRows.map((row) => row.id),
  );
  const branchFacts = { ownerId: branch.ownerId, abandoned: branch.abandonedMark };
  return mrRows.map((row) => toMrSnapshot(row, collaborators.get(row.id) ?? [], branchFacts));
}

export async function getBranchDetail(
  actorId: string | null,
  projectId: string,
  branchId: string,
  deps: ReadServiceDeps = {},
): Promise<BranchDetail> {
  const executor = resolveExecutor(deps);
  const project = await loadProjectById(executor, projectId);
  if (project === null) {
    throw notVisible();
  }
  const branch = await loadBranchForProject(executor, projectId, branchId);
  const [relatedMrs, headCommit] = await Promise.all([
    loadRelatedMrs(executor, projectId, branch),
    getLatestBranchCommit(executor, branchId),
  ]);
  const decision = decideResourceAccess({
    project: project.snapshot,
    actor: actorOf(actorId),
    resource: "branch_content",
    branch: {
      id: branch.id,
      projectId: branch.projectId,
      ownerId: branch.ownerId,
      abandoned: branch.abandonedMark,
      headCommitSeq: headCommit?.seq ?? 0,
    } satisfies BranchSnapshot,
    relatedMrs,
  });
  if (!decision.visible) {
    throw new HttpBoundaryError(decision.code);
  }
  const versionRows =
    headCommit === null
      ? []
      : await listBySource(executor, {
          projectId,
          sourceType: BRANCH_COMMIT_SOURCE,
          sourceId: headCommit.id,
        });
  return {
    id: branch.id,
    name: branch.name,
    owner_id: branch.ownerId,
    abandoned_mark: branch.abandonedMark,
    writable: isBranchWritable(actorId, branch.ownerId, project.snapshot.archived),
    paragraphs: projectBranchParagraphs(versionRows),
  };
}
