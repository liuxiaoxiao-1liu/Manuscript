/**
 * 合并请求读模型装载（02 §2、§5、§8.2）。
 */
import { asc, inArray } from "drizzle-orm";

import { branches, mergeRequestCollaborators } from "@db/schema";
import type { MergeSnapshot, MrSnapshot } from "@server/domain";
import type { Executor, MergeRequestRow } from "@server/repositories";
import { getMr } from "@server/repositories";

export async function listCollaboratorIdsByMr(
  executor: Executor,
  mrIds: readonly string[],
): Promise<Map<string, string[]>> {
  const grouped = new Map<string, string[]>();
  if (mrIds.length === 0) {
    return grouped;
  }
  const rows = await executor
    .select({
      mrId: mergeRequestCollaborators.mrId,
      userId: mergeRequestCollaborators.userId,
    })
    .from(mergeRequestCollaborators)
    .where(inArray(mergeRequestCollaborators.mrId, [...mrIds]))
    .orderBy(asc(mergeRequestCollaborators.createdAt), asc(mergeRequestCollaborators.userId));
  for (const row of rows) {
    const bucket = grouped.get(row.mrId);
    if (bucket === undefined) {
      grouped.set(row.mrId, [row.userId]);
      continue;
    }
    bucket.push(row.userId);
  }
  return grouped;
}

export interface BranchFacts {
  readonly ownerId: string;
  readonly abandoned: boolean;
}

export async function loadBranchFacts(
  executor: Executor,
  branchIds: readonly string[],
): Promise<Map<string, BranchFacts>> {
  const facts = new Map<string, BranchFacts>();
  if (branchIds.length === 0) {
    return facts;
  }
  const rows = await executor
    .select({
      id: branches.id,
      ownerId: branches.ownerId,
      abandoned: branches.abandonedMark,
    })
    .from(branches)
    .where(inArray(branches.id, [...branchIds]));
  for (const row of rows) {
    facts.set(row.id, { ownerId: row.ownerId, abandoned: row.abandoned });
  }
  return facts;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 02 §2 的 `merge_snapshot` 是 JSONB：形状不可信，校验失败按「无快照」处理而非抛错。 */
export function toMergeSnapshot(value: Record<string, unknown> | null): MergeSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }
  const { versionNo, mainRevisionSeq, mainRevisionToken, mergedAt, paragraphIds } = value;
  if (
    typeof versionNo !== "number" ||
    typeof mainRevisionSeq !== "number" ||
    typeof mainRevisionToken !== "string" ||
    typeof mergedAt !== "string" ||
    !Array.isArray(paragraphIds) ||
    !paragraphIds.every((item) => typeof item === "string")
  ) {
    return null;
  }
  return {
    versionNo,
    mainRevisionSeq,
    mainRevisionToken,
    mergedAt,
    paragraphIds: [...(paragraphIds as string[])],
  };
}

export function toMrSnapshot(
  row: MergeRequestRow,
  collaboratorIds: readonly string[],
  branch: BranchFacts | undefined,
): MrSnapshot {
  return {
    id: row.id,
    projectId: row.projectId,
    authorId: row.authorId,
    assigneeId: row.assigneeId,
    collaboratorIds: [...collaboratorIds],
    branchId: row.branchId,
    branchOwnerId: branch?.ownerId ?? "",
    branchAbandoned: branch?.abandoned ?? false,
    status: row.status,
    roundNumber: row.roundNumber,
    approvedBaseToken: row.approvedBaseToken,
    wasSelfReview: row.wasSelfReview,
    closeReason: row.closeReason,
    mergeSnapshot: toMergeSnapshot(row.mergeSnapshot),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface MrReadModel {
  readonly row: MergeRequestRow;
  readonly snapshot: MrSnapshot;
}

export async function loadMrById(executor: Executor, mrId: string): Promise<MrReadModel | null> {
  const row = await getMr(executor, mrId);
  if (row === null) {
    return null;
  }
  const collaborators = await listCollaboratorIdsByMr(executor, [row.id]);
  const branchFacts = await loadBranchFacts(executor, [row.branchId]);
  return {
    row,
    snapshot: toMrSnapshot(row, collaborators.get(row.id) ?? [], branchFacts.get(row.branchId)),
  };
}

/** 批量装配：列表页一次取协作者与分支状态，避免逐行回查（07 §8.2）。 */
export async function toMrSnapshots(
  executor: Executor,
  rows: readonly MergeRequestRow[],
): Promise<MrSnapshot[]> {
  const collaborators = await listCollaboratorIdsByMr(
    executor,
    rows.map((row) => row.id),
  );
  const branchFacts = await loadBranchFacts(
    executor,
    rows.map((row) => row.branchId),
  );
  return rows.map((row) =>
    toMrSnapshot(row, collaborators.get(row.id) ?? [], branchFacts.get(row.branchId)),
  );
}
