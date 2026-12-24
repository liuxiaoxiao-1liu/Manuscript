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
  listBySources,
  type SourceKey,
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

const snapshotKey = (key: SourceKey): string => `${key.sourceType}\u0000${key.sourceId}`;

/** 02 §2.1.2：主干内容行以内部 seq 的十进制字符串为 source_id；seq <= 0 视为空快照。 */
export async function loadMainSnapshotBySeq(
  executor: Executor,
  projectId: string,
  seq: number,
): Promise<ContentSnapshot> {
  if (!Number.isInteger(seq) || seq <= 0) {
    return emptySnapshot();
  }
  const key: SourceKey = { sourceType: MAIN_REVISION_SOURCE, sourceId: String(seq) };
  const grouped = await listBySources(executor, projectId, [key]);
  return fromRows(grouped.get(snapshotKey(key)) ?? []);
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
  const key: SourceKey = { sourceType: BRANCH_COMMIT_SOURCE, sourceId: commitId };
  const grouped = await listBySources(executor, projectId, [key]);
  return fromRows(grouped.get(snapshotKey(key)) ?? []);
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

async function resolveBaseSeq(
  executor: Executor,
  projectId: string,
  mr: MrSnapshot,
): Promise<number | null> {
  if (mr.approvedBaseToken !== null) {
    const revision = await findRevisionByToken(executor, mr.approvedBaseToken);
    if (revision === null || revision.projectId !== projectId) {
      return null;
    }
    return revision.seq;
  }
  return loadRoundBaseSeq(executor, mr.id, mr.roundNumber);
}

async function resolveApprovedBaseSeq(
  executor: Executor,
  projectId: string,
  token: string | null,
): Promise<number | null> {
  if (token === null || token === "") {
    return null;
  }
  const revision = await findRevisionByToken(executor, token);
  if (revision === null || revision.projectId !== projectId) {
    return null;
  }
  return revision.seq;
}

interface LoadedTriple {
  readonly base: ContentSnapshot | null;
  readonly current: ContentSnapshot;
  readonly head: ContentSnapshot;
}

async function loadTriple(
  executor: Executor,
  projectId: string,
  specs: {
    readonly baseSeq: number | null;
    readonly currentSeq: number;
    readonly headCommitId: string | null;
  },
): Promise<LoadedTriple> {
  const keys: SourceKey[] = [];
  if (specs.baseSeq !== null && specs.baseSeq > 0) {
    keys.push({ sourceType: MAIN_REVISION_SOURCE, sourceId: String(specs.baseSeq) });
  }
  if (specs.currentSeq > 0) {
    keys.push({ sourceType: MAIN_REVISION_SOURCE, sourceId: String(specs.currentSeq) });
  }
  if (specs.headCommitId !== null) {
    keys.push({ sourceType: BRANCH_COMMIT_SOURCE, sourceId: specs.headCommitId });
  }
  const grouped = await listBySources(executor, projectId, keys);
  const snapshotOf = (key: SourceKey | null): ContentSnapshot =>
    key === null ? emptySnapshot() : fromRows(grouped.get(snapshotKey(key)) ?? []);
  const base =
    specs.baseSeq !== null && specs.baseSeq > 0
      ? snapshotOf({ sourceType: MAIN_REVISION_SOURCE, sourceId: String(specs.baseSeq) })
      : null;
  const current =
    specs.currentSeq > 0
      ? snapshotOf({ sourceType: MAIN_REVISION_SOURCE, sourceId: String(specs.currentSeq) })
      : emptySnapshot();
  const head =
    specs.headCommitId !== null
      ? snapshotOf({ sourceType: BRANCH_COMMIT_SOURCE, sourceId: specs.headCommitId })
      : emptySnapshot();
  return { base, current, head };
}

/** T7：base 取评审依据，current 取当前主干，head 取分支头提交。 */
export async function loadReviewConflict(
  executor: Executor,
  input: ConflictLoadInput,
): Promise<ConflictSnapshots> {
  const [baseSeq, headCommitId] = await Promise.all([
    resolveBaseSeq(executor, input.projectId, input.mr),
    getBranchHeadCommitId(executor, input.mr.branchId),
  ]);
  const loaded = await loadTriple(executor, input.projectId, {
    baseSeq,
    currentSeq: input.currentSeq,
    headCommitId,
  });
  const triple: SnapshotTriple = {
    base: loaded.base ?? loaded.current,
    current: loaded.current,
    head: loaded.head,
  };
  const baseToken = input.mr.approvedBaseToken ?? input.currentToken;
  return { triple, probe: probeOf(triple, baseToken, input.currentToken) };
}

/** T8 / T10 / T11：base 只能来自 MR 上的 approved_base_token（02 §2.1.7、§5 硬约束 1）。 */
export async function loadApprovedConflict(
  executor: Executor,
  input: ConflictLoadInput,
): Promise<ConflictSnapshots> {
  const [baseSeq, headCommitId] = await Promise.all([
    resolveApprovedBaseSeq(executor, input.projectId, input.mr.approvedBaseToken),
    getBranchHeadCommitId(executor, input.mr.branchId),
  ]);
  const loaded = await loadTriple(executor, input.projectId, {
    baseSeq,
    currentSeq: input.currentSeq,
    headCommitId,
  });
  const triple: SnapshotTriple = {
    base: loaded.base ?? emptySnapshot(),
    current: loaded.current,
    head: loaded.head,
  };
  return {
    triple,
    probe: probeOf(triple, input.mr.approvedBaseToken ?? "", input.currentToken),
  };
}
