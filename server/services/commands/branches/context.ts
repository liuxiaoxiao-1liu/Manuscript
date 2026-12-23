/**
 * 分支命令的读模型装配：项目快照、分支关联 MR、基线快照。
 *
 * 基线口径见 02 §2.1.5：上一 `branch_commit` 快照；无提交时取到达时主干头，
 * 主干 `seq = 0` 取空快照（02 §2.1.9 同口径）。
 */
import type {
  ContentSnapshot,
  MrSnapshot,
  ParagraphSnapshotEntry,
  ProjectSnapshot,
} from "@server/domain";
import type {
  BranchRow,
  Executor,
  ParagraphVersionRow,
  ProjectPointer,
  Transaction,
} from "@server/repositories";
import {
  BRANCH_COMMIT_SOURCE,
  MAIN_REVISION_SOURCE,
  listActiveMemberRows,
  listBySource,
  listMergeRequestsByBranch,
} from "@server/repositories";

import { buildProjectSnapshot, listCollaboratorIdsByMr, toMrSnapshot } from "../../read-store";

export async function loadProjectSnapshot(
  transaction: Transaction,
  pointer: ProjectPointer,
): Promise<ProjectSnapshot> {
  const rows = await listActiveMemberRows(transaction, pointer.id);
  return buildProjectSnapshot(pointer, rows);
}

export async function loadBranchRelatedMrs(
  executor: Executor,
  projectId: string,
  branch: BranchRow,
): Promise<MrSnapshot[]> {
  const rows = await listMergeRequestsByBranch(executor, { projectId, branchId: branch.id });
  const collaborators = await listCollaboratorIdsByMr(
    executor,
    rows.map((row) => row.id),
  );
  const branchFacts = { ownerId: branch.ownerId, abandoned: branch.abandonedMark };
  return rows.map((row) => toMrSnapshot(row, collaborators.get(row.id) ?? [], branchFacts));
}

const toEntry = (row: ParagraphVersionRow): ParagraphSnapshotEntry => ({
  paragraphId: row.paragraphId,
  position: row.position,
  content: row.content,
  contentHash: row.contentHash,
  isTombstone: row.isTombstone,
});

export async function loadBranchBaseline(
  executor: Executor,
  pointer: ProjectPointer,
  branchId: string,
  latestCommitId: string | null,
): Promise<ContentSnapshot> {
  if (latestCommitId !== null) {
    const rows = await listBySource(executor, {
      projectId: pointer.id,
      sourceType: BRANCH_COMMIT_SOURCE,
      sourceId: latestCommitId,
    });
    return { entries: rows.map(toEntry) };
  }
  if (pointer.mainRevisionSeq <= 0) {
    return { entries: [] };
  }
  const rows = await listBySource(executor, {
    projectId: pointer.id,
    sourceType: MAIN_REVISION_SOURCE,
    sourceId: String(pointer.mainRevisionSeq),
  });
  return { entries: rows.map(toEntry) };
}
