/**
 * 合并链路的内容快照装载与冲突探针（02 §2.1.7）。
 *
 * T7 / T8 / T10 / T11 共用同一套输入：base / current / head 三份全量快照，
 * 变更集与交集判定交给领域层纯函数（02 §2.1.7「同源同函数」）。
 */
import { and, eq } from "drizzle-orm";

import { mergeRequestRounds } from "@db/schema";
import type { ConflictProbe, MrSnapshot } from "@server/domain";
import { computeChangedSets } from "@server/domain/content-snapshot";
import type {
  ContentSnapshot,
  ParagraphSnapshotEntry,
  SnapshotTriple,
} from "@server/domain/content-snapshot";
import type { Executor, ParagraphVersionRow } from "@server/repositories";
import {
  BRANCH_COMMIT_SOURCE,
  MAIN_REVISION_SOURCE,
  findRevisionByToken,
  getBranchHeadCommitId,
  listBySource,
} from "@server/repositories";

export interface ConflictSnapshots {
  readonly triple: SnapshotTriple;
  readonly probe: ConflictProbe;
}

const emptySnapshot = (): ContentSnapshot => ({ entries: [] });

const toEntry = (row: ParagraphVersionRow): ParagraphSnapshotEntry => ({
  paragraphId: row.paragraphId,
  position: row.position,
  content: row.content,
  contentHash: row.contentHash,
  isTombstone: row.isTombstone,
});

const fromRows = (rows: readonly ParagraphVersionRow[]): ContentSnapshot => ({
  entries: rows.map(toEntry),
});

/** 02 §2.1.2：主干内容行以内部 seq 的十进制字符串为 source_id；seq <= 0 视为空快照。 */
export async function loadMainSnapshotBySeq(
  executor: Executor,
  projectId: string,
  seq: number,
): Promise<ContentSnapshot> {
  if (!Number.isInteger(seq) || seq <= 0) {
    return emptySnapshot();
  }
  const rows = await listBySource(executor, {
    projectId,
    sourceType: MAIN_REVISION_SOURCE,
    sourceId: String(seq),
  });
  return fromRows(rows);
}

/**
 * 02 §2.1.7：base 由 approved_base_token 经 token 唯一索引还原 seq。
 * 初始版本（seq = 0）没有 main_revisions 行，按空快照处理（02 §2.1.9 同口径）。
 */
export async function loadMainSnapshotByToken(
  executor: Executor,
  projectId: string,
  token: string | null,
): Promise<ContentSnapshot> {
  if (token === null || token === "") {
    return emptySnapshot();
  }
  const revision = await findRevisionByToken(executor, token);
  if (revision === null || revision.projectId !== projectId) {
    return emptySnapshot();
  }
  return loadMainSnapshotBySeq(executor, projectId, revision.seq);
}

export async function loadBranchHeadSnapshot(
  executor: Executor,
  projectId: string,
  branchId: string,
): Promise<ContentSnapshot> {
  const commitId = await getBranchHeadCommitId(executor, branchId);
  if (commitId === null) {
    return emptySnapshot();
  }
  const rows = await listBySource(executor, {
    projectId,
    sourceType: BRANCH_COMMIT_SOURCE,
    sourceId: commitId,
  });
  return fromRows(rows);
}

async function loadRoundBaseSeq(
  executor: Executor,
  mrId: string,
  roundNumber: number,
): Promise<number | null> {
  const rows = await executor
    .select({ baseRevisionInternal: mergeRequestRounds.baseRevisionInternal })
    .from(mergeRequestRounds)
    .where(and(eq(mergeRequestRounds.mrId, mrId), eq(mergeRequestRounds.roundNumber, roundNumber)))
    .limit(1);
  const raw = rows[0]?.baseRevisionInternal ?? null;
  if (raw === null || !/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number.parseInt(raw, 10);
  return parsed >= 0 ? parsed : null;
}

/**
 * T7 冲突复算的 base：优先 MR 上已有的 approved_base_token（种子/兼容数据），
 * 否则取当前评审轮次的 base_revision_internal（02 §2.1.2 轮次行定位评审依据）。
 * 两者都缺失视为无评审基准信息，退回当前主干快照（避免把全部既有段落误判为改动）。
 */
async function loadReviewBaseSnapshot(
  executor: Executor,
  projectId: string,
  mr: MrSnapshot,
): Promise<ContentSnapshot | null> {
  if (mr.approvedBaseToken !== null) {
    return loadMainSnapshotByToken(executor, projectId, mr.approvedBaseToken);
  }
  const seq = await loadRoundBaseSeq(executor, mr.id, mr.roundNumber);
  return seq === null ? null : loadMainSnapshotBySeq(executor, projectId, seq);
}

function probeOf(triple: SnapshotTriple, baseToken: string, mainToken: string): ConflictProbe {
  const changed = computeChangedSets(triple);
  return {
    baseToken,
    mainToken,
    mainChangedParagraphIds: changed.mainChangedParagraphIds,
    branchChangedParagraphIds: changed.branchChangedParagraphIds,
  };
}

export interface ConflictLoadInput {
  readonly projectId: string;
  readonly currentSeq: number;
  readonly currentToken: string;
  readonly mr: MrSnapshot;
}

/** T7：base 取评审依据，current 取当前主干，head 取分支头提交。 */
export async function loadReviewConflict(
  executor: Executor,
  input: ConflictLoadInput,
): Promise<ConflictSnapshots> {
  const current = await loadMainSnapshotBySeq(executor, input.projectId, input.currentSeq);
  const base = (await loadReviewBaseSnapshot(executor, input.projectId, input.mr)) ?? current;
  const head = await loadBranchHeadSnapshot(executor, input.projectId, input.mr.branchId);
  const triple: SnapshotTriple = { base, current, head };
  const baseToken = input.mr.approvedBaseToken ?? input.currentToken;
  return { triple, probe: probeOf(triple, baseToken, input.currentToken) };
}

/** T8 / T10 / T11：base 只能来自 MR 上的 approved_base_token（02 §2.1.7、§5 硬约束 1）。 */
export async function loadApprovedConflict(
  executor: Executor,
  input: ConflictLoadInput,
): Promise<ConflictSnapshots> {
  const base = await loadMainSnapshotByToken(executor, input.projectId, input.mr.approvedBaseToken);
  const current = await loadMainSnapshotBySeq(executor, input.projectId, input.currentSeq);
  const head = await loadBranchHeadSnapshot(executor, input.projectId, input.mr.branchId);
  const triple: SnapshotTriple = { base, current, head };
  return {
    triple,
    probe: probeOf(triple, input.mr.approvedBaseToken ?? "", input.currentToken),
  };
}
