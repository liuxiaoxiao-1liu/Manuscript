/**
 * 冲突面板的三份快照与主干历史装载（02 §2.1.2、§2.1.7、§9）。
 */
import { and, asc, eq } from "drizzle-orm";
import { mainRevisions, mergeRequests } from "@db/schema";
import type { ContentSnapshot, ParagraphSnapshotEntry, SnapshotTriple } from "@server/domain";
import {
  BRANCH_COMMIT_SOURCE,
  MAIN_REVISION_SOURCE,
  MERGED,
  findRevisionByToken,
  getBranchHeadCommitId,
  getMrRound,
  listBySource,
} from "@server/repositories";
import type { Executor, ParagraphVersionRow } from "@server/repositories";
import { toMergeSnapshot } from "./read-store";

export interface BaseSnapshotInput {
  readonly projectId: string;
  readonly mrId: string;
  readonly roundNumber: number;
  readonly approvedBaseToken: string | null;
}
export interface SnapshotTripleInput extends BaseSnapshotInput {
  readonly currentSeq: number;
  readonly branchId: string;
}
export type OwnerHistoryEntry = {
  readonly version_no: number;
  readonly date_utc: string;
  readonly source_mr_id: string | null;
};
export type AuthorHistoryEntry = { readonly version_no: number; readonly date_utc: string };

const EMPTY_SNAPSHOT: ContentSnapshot = { entries: [] };
const toEntry = (row: ParagraphVersionRow): ParagraphSnapshotEntry => ({
  paragraphId: row.paragraphId,
  position: row.position,
  content: row.content,
  contentHash: row.contentHash,
  isTombstone: row.isTombstone,
});

async function loadMainSnapshot(
  executor: Executor,
  projectId: string,
  seq: number,
): Promise<ContentSnapshot> {
  if (!Number.isInteger(seq) || seq <= 0) {
    return EMPTY_SNAPSHOT;
  }
  const rows = await listBySource(executor, {
    projectId,
    sourceType: MAIN_REVISION_SOURCE,
    sourceId: String(seq),
  });
  return { entries: rows.map(toEntry) };
}

async function loadApprovedBaseSnapshot(
  executor: Executor,
  projectId: string,
  token: string | null,
): Promise<ContentSnapshot> {
  if (token === null || token === "") {
    return EMPTY_SNAPSHOT;
  }
  const revision = await findRevisionByToken(executor, token);
  if (revision === null || revision.projectId !== projectId) {
    return EMPTY_SNAPSHOT;
  }
  return loadMainSnapshot(executor, projectId, revision.seq);
}

/** 02 §2.1.2：轮次行 `base_revision_internal` 是主干 seq 的十进制字符串。 */
const parseRoundBaseSeq = (raw: string | null): number | null => {
  if (raw === null || !/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
};

// 02 §2.1.7 冲突面板展示基线口径：当前轮次轮次基线优先，缺失/为空时回落 approved_base_token。
async function loadBaseSnapshot(
  executor: Executor,
  input: BaseSnapshotInput,
): Promise<ContentSnapshot> {
  const round = await getMrRound(executor, {
    mrId: input.mrId,
    roundNumber: input.roundNumber,
  });
  const roundSeq = parseRoundBaseSeq(round?.baseRevisionInternal ?? null);
  if (roundSeq !== null) {
    return loadMainSnapshot(executor, input.projectId, roundSeq);
  }
  return loadApprovedBaseSnapshot(executor, input.projectId, input.approvedBaseToken);
}

async function loadHeadSnapshot(
  executor: Executor,
  projectId: string,
  branchId: string,
): Promise<ContentSnapshot> {
  const commitId = await getBranchHeadCommitId(executor, branchId);
  if (commitId === null) {
    return EMPTY_SNAPSHOT;
  }
  const rows = await listBySource(executor, {
    projectId,
    sourceType: BRANCH_COMMIT_SOURCE,
    sourceId: commitId,
  });
  return { entries: rows.map(toEntry) };
}

export async function loadSnapshotTriple(
  executor: Executor,
  input: SnapshotTripleInput,
): Promise<SnapshotTriple> {
  const [base, current, head] = await Promise.all([
    loadBaseSnapshot(executor, input),
    loadMainSnapshot(executor, input.projectId, input.currentSeq),
    loadHeadSnapshot(executor, input.projectId, input.branchId),
  ]);
  return { base, current, head };
}

const formatUtcDate = (date: Date): string => date.toISOString().slice(0, 10);

async function loadMergedSourceMap(
  executor: Executor,
  projectId: string,
): Promise<Map<number, string>> {
  const rows = await executor
    .select({ id: mergeRequests.id, mergeSnapshot: mergeRequests.mergeSnapshot })
    .from(mergeRequests)
    .where(and(eq(mergeRequests.projectId, projectId), eq(mergeRequests.status, MERGED)))
    .orderBy(asc(mergeRequests.createdAt), asc(mergeRequests.id));
  const sources = new Map<number, string>();
  for (const row of rows) {
    const snapshot = toMergeSnapshot(row.mergeSnapshot);
    if (snapshot !== null && !sources.has(snapshot.mainRevisionSeq)) {
      sources.set(snapshot.mainRevisionSeq, row.id);
    }
  }
  return sources;
}

export async function loadOwnerMainHistory(
  executor: Executor,
  projectId: string,
): Promise<OwnerHistoryEntry[]> {
  const [revisions, sources] = await Promise.all([
    executor
      .select({
        seq: mainRevisions.seq,
        versionNo: mainRevisions.versionNo,
        createdAt: mainRevisions.createdAt,
      })
      .from(mainRevisions)
      .where(eq(mainRevisions.projectId, projectId))
      .orderBy(asc(mainRevisions.seq)),
    loadMergedSourceMap(executor, projectId),
  ]);
  return revisions.map((revision) => ({
    version_no: revision.versionNo,
    date_utc: formatUtcDate(revision.createdAt),
    source_mr_id: sources.get(revision.seq) ?? null,
  }));
}

export async function loadAuthorMainHistory(
  executor: Executor,
  projectId: string,
): Promise<AuthorHistoryEntry[]> {
  const revisions = await executor
    .select({ versionNo: mainRevisions.versionNo, createdAt: mainRevisions.createdAt })
    .from(mainRevisions)
    .where(eq(mainRevisions.projectId, projectId))
    .orderBy(asc(mainRevisions.seq));
  return revisions.map((revision) => ({
    version_no: revision.versionNo,
    date_utc: formatUtcDate(revision.createdAt),
  }));
}
