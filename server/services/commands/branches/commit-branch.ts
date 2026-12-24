/**
 * 分支提交（02 §3.1、§2.1.5 分支提交路径）：仅分支所有者可写。
 *
 * 事务顺序：项目行锁 → 分支行锁 → 分配新段落 ID → 读基线 → 构建全量快照 →
 * 插入 branch_commit → 批量插入 paragraph_versions。旧快照与旧内容行不可变。
 */
import { randomUUID } from "node:crypto";

import type { BranchSnapshot, ContentSnapshot, ParagraphSnapshotEntry } from "@server/domain";
import {
  EMPTY_CONTENT_HASH,
  actorOf,
  aggregateContentHash,
  buildBranchSnapshot,
  computeContentHash,
  decideWriteAccess,
  normalizeContent,
} from "@server/domain";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import type { Database, ProjectPointer, Transaction } from "@server/repositories";
import {
  BRANCH_COMMIT_SOURCE,
  allocateParagraphIds,
  createLockTracker,
  getLatestBranchCommit,
  insertBranchCommit,
  insertSnapshot,
  lockBranch,
  lockProject,
} from "@server/repositories";

import { getServiceDatabaseForWrite } from "../../deps";
import { loadBranchBaseline, loadBranchRelatedMrs, loadProjectSnapshot } from "./context";
import type {
  BranchCommandDeps,
  BranchCommitResult,
  CommitBranchInput,
  CommitParagraphInput,
} from "./types";

function resolveDb(deps: BranchCommandDeps): Database {
  return deps.db ?? getServiceDatabaseForWrite();
}

function assertUniqueParagraphIds(items: readonly CommitParagraphInput[]): void {
  const seen = new Set<string>();
  for (const item of items) {
    if (item.paragraph_id === null) {
      continue;
    }
    if (seen.has(item.paragraph_id)) {
      throw new HttpBoundaryError(ERROR_CODES.invalid_request, {
        cause: { reason: "duplicate-paragraph-id" },
      });
    }
    seen.add(item.paragraph_id);
  }
}

interface BuildSnapshotArgs {
  readonly items: readonly CommitParagraphInput[];
  readonly baseline: ContentSnapshot;
  readonly newParagraphIds: readonly string[];
}

function buildNextSnapshot(args: BuildSnapshotArgs): ContentSnapshot {
  const baselineIds = new Set(args.baseline.entries.map((entry) => entry.paragraphId));
  const mentioned = new Set<string>();
  const entries: ParagraphSnapshotEntry[] = [];
  let cursor = 0;

  args.items.forEach((item, index) => {
    if (item.paragraph_id === null) {
      const paragraphId = args.newParagraphIds[cursor];
      cursor += 1;
      if (paragraphId === undefined) {
        throw new Error("新段落 ID 分配数量不足");
      }
      const content = normalizeContent(item.content);
      entries.push({
        paragraphId,
        position: index,
        content,
        contentHash: computeContentHash(content),
        isTombstone: false,
      });
      return;
    }
    if (!baselineIds.has(item.paragraph_id)) {
      throw new HttpBoundaryError(ERROR_CODES.invalid_request, {
        cause: { reason: "unknown-paragraph-id" },
      });
    }
    mentioned.add(item.paragraph_id);
    const content = normalizeContent(item.content);
    entries.push({
      paragraphId: item.paragraph_id,
      position: index,
      content,
      contentHash: computeContentHash(content),
      isTombstone: false,
    });
  });

  appendTombstones(entries, mentioned, args.baseline);
  return buildBranchSnapshot(entries);
}

function appendTombstones(
  entries: ParagraphSnapshotEntry[],
  mentioned: ReadonlySet<string>,
  baseline: ContentSnapshot,
): void {
  const baselineOrdered = [...baseline.entries].sort(
    (left, right) => left.position - right.position,
  );
  for (const entry of baselineOrdered) {
    if (mentioned.has(entry.paragraphId)) {
      continue;
    }
    entries.push({
      paragraphId: entry.paragraphId,
      position: entries.length,
      content: "",
      contentHash: EMPTY_CONTENT_HASH,
      isTombstone: true,
    });
  }
}

function projectParagraphs(snapshot: ContentSnapshot) {
  return snapshot.entries
    .filter((entry) => !entry.isTombstone)
    .sort((left, right) => left.position - right.position)
    .map((entry) => ({
      paragraph_id: entry.paragraphId,
      position: entry.position,
      content: entry.content,
    }));
}

async function authorizeCommit(
  transaction: Transaction,
  actorId: string,
  input: CommitBranchInput,
  pointer: ProjectPointer,
) {
  const project = await loadProjectSnapshot(transaction, pointer);
  const branch = await lockBranch(transaction, input.projectId, input.branchId);
  if (branch === null) {
    throw new HttpBoundaryError(ERROR_CODES.not_found);
  }
  const relatedMrs = await loadBranchRelatedMrs(transaction, input.projectId, branch);
  const latest = await getLatestBranchCommit(transaction, branch.id);
  const branchSnapshot: BranchSnapshot = {
    id: branch.id,
    projectId: branch.projectId,
    ownerId: branch.ownerId,
    abandoned: branch.abandonedMark,
    headCommitSeq: latest?.seq ?? 0,
  };
  const access = decideWriteAccess({
    project,
    actor: actorOf(actorId),
    action: "edit_branch",
    branch: branchSnapshot,
    relatedMrs,
  });
  if (!access.allowed) {
    throw new HttpBoundaryError(access.code);
  }
  return { branch, latest };
}

async function executeCommitBranch(
  transaction: Transaction,
  actorId: string,
  input: CommitBranchInput,
  now: Date,
  newId: (prefix: string) => string,
): Promise<BranchCommitResult> {
  const tracker = createLockTracker();
  const pointer = await lockProject(transaction, input.projectId, tracker);
  if (pointer === null) {
    throw new HttpBoundaryError(ERROR_CODES.not_found);
  }
  const { branch, latest } = await authorizeCommit(transaction, actorId, input, pointer);
  const newCount = input.paragraphs.filter((item) => item.paragraph_id === null).length;
  const newParagraphIds = await allocateParagraphIds(transaction, {
    projectId: input.projectId,
    count: newCount,
  });
  const baseline = await loadBranchBaseline(transaction, pointer, branch.id, latest?.id ?? null);
  const snapshot = buildNextSnapshot({
    items: input.paragraphs,
    baseline,
    newParagraphIds,
  });
  const contentHash = aggregateContentHash(snapshot);
  const commit = await insertBranchCommit(transaction, {
    id: newId("commit"),
    branchId: branch.id,
    seq: (latest?.seq ?? 0) + 1,
    contentHash,
    createdAt: now,
  });
  await insertSnapshot(transaction, {
    projectId: input.projectId,
    sourceType: BRANCH_COMMIT_SOURCE,
    sourceId: commit.id,
    snapshot,
  });
  return {
    commit_id: commit.id,
    branch_id: branch.id,
    seq: commit.seq,
    content_hash: commit.contentHash,
    paragraphs: projectParagraphs(snapshot),
  };
}

export async function commitBranch(
  actorId: string | null,
  input: CommitBranchInput,
  deps: BranchCommandDeps = {},
): Promise<BranchCommitResult> {
  if (actorId === null) {
    throw new HttpBoundaryError(ERROR_CODES.unauthenticated);
  }
  assertUniqueParagraphIds(input.paragraphs);
  const db = resolveDb(deps);
  const now = deps.now ?? new Date();
  const newId = deps.newId ?? ((prefix: string) => `${prefix}-${randomUUID()}`);
  return db.transaction((transaction) =>
    executeCommitBranch(transaction, actorId, input, now, newId),
  );
}
