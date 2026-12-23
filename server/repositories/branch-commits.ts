import { desc, eq } from "drizzle-orm";

import { branchCommits } from "../../db/schema";
import type { Executor, Transaction } from "./db-types";

// 07 §8.2：禁止 SELECT *，列白名单显式列出（字段集合见 02 §2 `branch_commit` 表）。
const branchCommitColumns = {
  id: branchCommits.id,
  branchId: branchCommits.branchId,
  seq: branchCommits.seq,
  contentHash: branchCommits.contentHash,
  createdAt: branchCommits.createdAt,
} as const;

/**
 * 02 §2.1.2：只读原语，返回分支头提交 ID（`seq` 最大的 `branch_commit.id`）。
 * 无提交时返回 null，由调用方按空快照处理；列白名单只取 `id`（07 §8.2 禁 `SELECT *`）。
 */
export async function getBranchHeadCommitId(
  executor: Executor,
  branchId: string,
): Promise<string | null> {
  const rows = await executor
    .select({ id: branchCommits.id })
    .from(branchCommits)
    .where(eq(branchCommits.branchId, branchId))
    .orderBy(desc(branchCommits.seq))
    .limit(1);
  return rows[0]?.id ?? null;
}

export interface BranchCommitRow {
  readonly id: string;
  readonly branchId: string;
  readonly seq: number;
  readonly contentHash: string;
  readonly createdAt: Date;
}

// 02 §2.1.5：分支提交以「上一条 branch_commit」为基线，读当前头提交是唯一入口。
export async function getLatestBranchCommit(
  executor: Executor,
  branchId: string,
): Promise<BranchCommitRow | null> {
  const rows = await executor
    .select(branchCommitColumns)
    .from(branchCommits)
    .where(eq(branchCommits.branchId, branchId))
    .orderBy(desc(branchCommits.seq))
    .limit(1);
  return rows[0] ?? null;
}

export interface InsertBranchCommitInput {
  readonly id: string;
  readonly branchId: string;
  readonly seq: number;
  readonly contentHash: string;
  readonly createdAt?: Date;
}

export async function insertBranchCommit(
  transaction: Transaction,
  input: InsertBranchCommitInput,
): Promise<BranchCommitRow> {
  const values: typeof branchCommits.$inferInsert = {
    id: input.id,
    branchId: input.branchId,
    seq: input.seq,
    contentHash: input.contentHash,
  };
  if (input.createdAt !== undefined) {
    values.createdAt = input.createdAt;
  }
  const rows = await transaction
    .insert(branchCommits)
    .values(values)
    .returning(branchCommitColumns);
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`branch_commit 写入未返回行：${input.id}`);
  }
  return row;
}
