import { desc, eq } from "drizzle-orm";

import { mainRevisions } from "../../db/schema";
import { assertContentSnapshot, type ContentSnapshot } from "../domain/content-snapshot";
import { MAIN_ADVANCED, NOT_FOUND } from "./contract-bindings";
import type { Executor, Transaction } from "./db-types";
import { asUniqueViolation } from "./db-types";
import type { LockTracker } from "./lock-order";
import type { RepoOutcome } from "./outcomes";
import { repoFailure, repoSuccess } from "./outcomes";
import { insertSnapshot, MAIN_REVISION_SOURCE } from "./paragraph-versions";
import { advanceProjectMainPointer, getProjectById, lockProject } from "./projects";

const mainRevisionColumns = {
  projectId: mainRevisions.projectId,
  seq: mainRevisions.seq,
  token: mainRevisions.token,
  versionNo: mainRevisions.versionNo,
  createdAt: mainRevisions.createdAt,
} as const;

export interface MainRevisionRow {
  readonly projectId: string;
  readonly seq: number;
  readonly token: string;
  readonly versionNo: number;
  readonly createdAt: Date;
}

// 02 §5 锁序第三步：主干行。主干的可变状态就是「头部版本行」，
// 追加版本必须先锁它，才能保证 seq 分配与 version_no 连续（02 §9）。
export async function lockMainHead(
  transaction: Transaction,
  projectId: string,
  tracker?: LockTracker,
): Promise<MainRevisionRow | null> {
  tracker?.acquire("main_revision");
  const rows = await transaction
    .select(mainRevisionColumns)
    .from(mainRevisions)
    .where(eq(mainRevisions.projectId, projectId))
    .orderBy(desc(mainRevisions.seq))
    .limit(1)
    .for("update");
  return rows[0] ?? null;
}

export async function getMainHead(
  executor: Executor,
  projectId: string,
): Promise<MainRevisionRow | null> {
  const rows = await executor
    .select(mainRevisionColumns)
    .from(mainRevisions)
    .where(eq(mainRevisions.projectId, projectId))
    .orderBy(desc(mainRevisions.seq))
    .limit(1);
  return rows[0] ?? null;
}

// 02 §9：主干历史投影按 seq 升序展示，仓储只提供倒序取最近 N 条的读原语，
// 投影裁剪（隐藏内部 seq/来源）由 service 负责，不在这里混入可见性判断。
export async function listRecentMainRevisions(
  executor: Executor,
  input: { readonly projectId: string; readonly limit: number },
): Promise<MainRevisionRow[]> {
  return executor
    .select(mainRevisionColumns)
    .from(mainRevisions)
    .where(eq(mainRevisions.projectId, input.projectId))
    .orderBy(desc(mainRevisions.seq))
    .limit(input.limit);
}

// 02 §2.1.2：token 只对外做 CAS，冲突基准还原成内部 seq 时走 token 唯一索引。
export async function findRevisionByToken(
  executor: Executor,
  token: string,
): Promise<MainRevisionRow | null> {
  const rows = await executor
    .select(mainRevisionColumns)
    .from(mainRevisions)
    .where(eq(mainRevisions.token, token))
    .limit(1);
  return rows[0] ?? null;
}

export interface AppendMainRevisionInput {
  readonly projectId: string;
  readonly expectedSeq: number;
  readonly expectedToken: string;
  readonly nextToken: string;
}

interface InsertMainRevisionInput {
  readonly projectId: string;
  readonly seq: number;
  readonly token: string;
}

// 返回 null 表示唯一索引兜底命中（并发下另一条合并已经占了同一 seq 或 token）。
async function insertMainRevision(
  transaction: Transaction,
  input: InsertMainRevisionInput,
): Promise<MainRevisionRow | null> {
  try {
    const rows = await transaction
      .insert(mainRevisions)
      .values({
        projectId: input.projectId,
        seq: input.seq,
        token: input.token,
        // version_no 只在展示层出现，按内部 seq 升序分配，保证严格递增且连续（02 §9）。
        versionNo: input.seq,
      })
      .returning(mainRevisionColumns);
    return rows[0] ?? null;
  } catch (error) {
    if (asUniqueViolation(error) !== null) {
      return null;
    }
    throw error;
  }
}

// 合并链路 ③ 的持久化原语：主干行锁内追加一个版本并把项目指针前移。
// expectedToken 是客户端乐观锁（01 §7），冲突基准仍是 MR 的 approved_base_token，判在 service。
export async function appendMainRevision(
  transaction: Transaction,
  input: AppendMainRevisionInput,
  tracker?: LockTracker,
): Promise<RepoOutcome<MainRevisionRow>> {
  const project = await lockProject(transaction, input.projectId, tracker);
  if (project === null) {
    return repoFailure(NOT_FOUND);
  }
  const head = await lockMainHead(transaction, input.projectId, tracker);
  const currentToken = project.mainRevisionToken;
  if (
    project.mainRevisionSeq !== input.expectedSeq ||
    currentToken !== input.expectedToken ||
    (head !== null && head.seq !== input.expectedSeq)
  ) {
    return repoFailure(MAIN_ADVANCED, { currentMainRevisionToken: currentToken });
  }

  const nextSeq = project.mainRevisionSeq + 1;
  const inserted = await insertMainRevision(transaction, {
    projectId: input.projectId,
    seq: nextSeq,
    token: input.nextToken,
  });
  if (inserted === null) {
    return repoFailure(MAIN_ADVANCED, { currentMainRevisionToken: currentToken });
  }

  const advanced = await advanceProjectMainPointer(transaction, {
    projectId: input.projectId,
    expectedSeq: input.expectedSeq,
    nextSeq,
    nextToken: input.nextToken,
    tracker,
  });
  if (advanced === 0) {
    return repoFailure(MAIN_ADVANCED, { currentMainRevisionToken: currentToken });
  }
  return repoSuccess(inserted);
}

export interface AppendMainRevisionWithSnapshotInput extends AppendMainRevisionInput {
  readonly snapshot: ContentSnapshot;
}

// 02 §2.1.5 合并路径 ④⑤⑦：版本行与内容行同事务落库，内容不完整就不推进项目指针。
// 锁序沿用 02 §5 的「项目行 → 主干行」，不在本原语内新增任何锁。
export async function appendMainRevisionWithSnapshot(
  transaction: Transaction,
  input: AppendMainRevisionWithSnapshotInput,
  tracker?: LockTracker,
): Promise<RepoOutcome<MainRevisionRow>> {
  assertContentSnapshot(input.snapshot);
  const project = await lockProject(transaction, input.projectId, tracker);
  if (project === null) {
    return repoFailure(NOT_FOUND);
  }
  const head = await lockMainHead(transaction, input.projectId, tracker);
  const currentToken = project.mainRevisionToken;
  if (
    project.mainRevisionSeq !== input.expectedSeq ||
    currentToken !== input.expectedToken ||
    (head !== null && head.seq !== input.expectedSeq)
  ) {
    return repoFailure(MAIN_ADVANCED, { currentMainRevisionToken: currentToken });
  }

  const nextSeq = project.mainRevisionSeq + 1;
  const inserted = await insertMainRevision(transaction, {
    projectId: input.projectId,
    seq: nextSeq,
    token: input.nextToken,
  });
  if (inserted === null) {
    return repoFailure(MAIN_ADVANCED, { currentMainRevisionToken: currentToken });
  }

  await insertSnapshot(transaction, {
    projectId: input.projectId,
    sourceType: MAIN_REVISION_SOURCE,
    sourceId: String(nextSeq),
    snapshot: input.snapshot,
  });

  const advanced = await advanceProjectMainPointer(transaction, {
    projectId: input.projectId,
    expectedSeq: input.expectedSeq,
    nextSeq,
    nextToken: input.nextToken,
    tracker,
  });
  if (advanced === 0) {
    return repoFailure(MAIN_ADVANCED, { currentMainRevisionToken: currentToken });
  }
  return repoSuccess(inserted);
}

export interface MainBaseComparison {
  readonly currentSeq: number;
  readonly currentToken: string;
  readonly advancedSinceApproval: boolean;
}

// 合并链路 ③ 的第一判据：approved_base_token 与当前主干 token 是否相同。
// 只做判定不做裁决，冲突（段落交集）在内容模块，见 02 §5 硬约束 1。
export async function compareMainBase(
  executor: Executor,
  input: { readonly projectId: string; readonly approvedBaseToken: string },
): Promise<MainBaseComparison | null> {
  const project = await getProjectById(executor, input.projectId);
  if (project === null) {
    return null;
  }
  return {
    currentSeq: project.mainRevisionSeq,
    currentToken: project.mainRevisionToken,
    advancedSinceApproval: project.mainRevisionToken !== input.approvedBaseToken,
  };
}
