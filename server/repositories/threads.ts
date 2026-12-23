import { and, eq } from "drizzle-orm";

import type { ThreadStatus } from "../../contracts/enums";
import { threads } from "../../db/schema";
import type { Executor, Transaction } from "./db-types";

const threadColumns = {
  id: threads.id,
  mrId: threads.mrId,
  paragraphId: threads.paragraphId,
  status: threads.status,
  createdAt: threads.createdAt,
} as const;

export type ThreadRow = Pick<typeof threads.$inferSelect, keyof typeof threadColumns>;

export async function getThreadById(
  executor: Executor,
  threadId: string,
): Promise<ThreadRow | null> {
  const rows = await executor
    .select(threadColumns)
    .from(threads)
    .where(eq(threads.id, threadId))
    .limit(1);
  return rows[0] ?? null;
}

export interface InsertThreadInput {
  readonly id: string;
  readonly mrId: string;
  readonly paragraphId: string;
  readonly status: ThreadStatus;
  readonly createdAt?: Date | undefined;
}

export async function insertThread(
  transaction: Transaction,
  input: InsertThreadInput,
): Promise<ThreadRow> {
  const values: typeof threads.$inferInsert = {
    id: input.id,
    mrId: input.mrId,
    paragraphId: input.paragraphId,
    status: input.status,
  };
  if (input.createdAt !== undefined) {
    values.createdAt = input.createdAt;
  }
  const rows = await transaction.insert(threads).values(values).returning(threadColumns);
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`讨论串写入未返回行：${input.id}`);
  }
  return row;
}

export interface UpdateThreadStatusInput {
  readonly threadId: string;
  readonly mrId: string;
  readonly status: ThreadStatus;
}

// 同时限制 mr_id，避免凭 threadId 跨 MR 改写（07 §7 对象级授权）。
export async function updateThreadStatus(
  transaction: Transaction,
  input: UpdateThreadStatusInput,
): Promise<ThreadRow | null> {
  const rows = await transaction
    .update(threads)
    .set({ status: input.status })
    .where(and(eq(threads.id, input.threadId), eq(threads.mrId, input.mrId)))
    .returning(threadColumns);
  return rows[0] ?? null;
}
