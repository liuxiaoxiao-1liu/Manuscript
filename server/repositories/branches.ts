import { and, eq } from "drizzle-orm";

import { branches } from "../../db/schema";
import type { Executor, Transaction } from "./db-types";

// 07 §8.2：禁止 SELECT *，列白名单显式列出（字段集合见 02 §2 `branch` 表）。
const branchColumns = {
  id: branches.id,
  projectId: branches.projectId,
  ownerId: branches.ownerId,
  name: branches.name,
  abandonedMark: branches.abandonedMark,
  createdAt: branches.createdAt,
} as const;

export interface BranchRow {
  readonly id: string;
  readonly projectId: string;
  readonly ownerId: string;
  readonly name: string;
  readonly abandonedMark: boolean;
  readonly createdAt: Date;
}

// 01 §1：所有项目内查询必须带 project_id；跨项目 ID 按不存在处理。
export async function getBranchInProject(
  executor: Executor,
  projectId: string,
  branchId: string,
): Promise<BranchRow | null> {
  const rows = await executor
    .select(branchColumns)
    .from(branches)
    .where(and(eq(branches.id, branchId), eq(branches.projectId, projectId)))
    .limit(1);
  return rows[0] ?? null;
}

// 02 §3.1：分支提交在同一事务内以项目行锁 → 分支行锁串行化，保证 seq 分配不重复。
export async function lockBranch(
  transaction: Transaction,
  projectId: string,
  branchId: string,
): Promise<BranchRow | null> {
  const rows = await transaction
    .select(branchColumns)
    .from(branches)
    .where(and(eq(branches.id, branchId), eq(branches.projectId, projectId)))
    .limit(1)
    .for("update");
  return rows[0] ?? null;
}

export interface InsertBranchInput {
  readonly id: string;
  readonly projectId: string;
  readonly ownerId: string;
  readonly name: string;
}

export async function insertBranch(
  transaction: Transaction,
  input: InsertBranchInput,
): Promise<BranchRow> {
  const rows = await transaction
    .insert(branches)
    .values({
      id: input.id,
      projectId: input.projectId,
      ownerId: input.ownerId,
      name: input.name,
    })
    .returning(branchColumns);
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`branch 写入未返回行：${input.id}`);
  }
  return row;
}
