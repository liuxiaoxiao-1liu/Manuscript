import { and, eq, lt } from "drizzle-orm";

import { mergeIdempotency } from "../../db/schema";
import type { Database, Executor, Transaction } from "./db-types";
import { asUniqueViolation } from "./db-types";

const idempotencyColumns = {
  mrId: mergeIdempotency.mrId,
  clientRequestId: mergeIdempotency.clientRequestId,
  resultJson: mergeIdempotency.resultJson,
  createdAt: mergeIdempotency.createdAt,
} as const;

export type MergeIdempotencyRow = Pick<
  typeof mergeIdempotency.$inferSelect,
  keyof typeof idempotencyColumns
>;

// 胜方先占位再落定，占位值只在胜方自己的事务里可见（提交前对外不可见），
// 因此落败方读到的必然是已落定的首次结果（02 §5 ③ 幂等键 INSERT 优先）。
const PLACEHOLDER_STATE = "processing";

export interface MergeIdempotencyKey {
  readonly mrId: string;
  readonly clientRequestId: string;
}

export type MergeIdempotencyClaim =
  | { readonly status: "claimed" }
  | {
      readonly status: "duplicate";
      readonly result: Record<string, unknown>;
      readonly createdAt: Date;
    };

async function readResult(
  transaction: Transaction,
  key: MergeIdempotencyKey,
): Promise<MergeIdempotencyRow | null> {
  const rows = await transaction
    .select(idempotencyColumns)
    .from(mergeIdempotency)
    .where(
      and(
        eq(mergeIdempotency.mrId, key.mrId),
        eq(mergeIdempotency.clientRequestId, key.clientRequestId),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

// 落败方在 INSERT 上被唯一索引挡住时会等待胜方事务结束（Postgres 推测插入锁），
// 因此这里读到的一定是已提交的首次结果；读不到说明有人提交了占位又没落定，属于故障。
export async function claimMergeIdempotency(
  transaction: Transaction,
  key: MergeIdempotencyKey,
): Promise<MergeIdempotencyClaim> {
  let inserted: MergeIdempotencyRow | undefined;
  try {
    const rows = await transaction
      .insert(mergeIdempotency)
      .values({
        mrId: key.mrId,
        clientRequestId: key.clientRequestId,
        resultJson: { state: PLACEHOLDER_STATE },
      })
      .onConflictDoNothing({
        target: [mergeIdempotency.mrId, mergeIdempotency.clientRequestId],
      })
      .returning(idempotencyColumns);
    inserted = rows[0];
  } catch (error) {
    if (asUniqueViolation(error) === null) {
      throw error;
    }
  }
  if (inserted !== undefined) {
    return { status: "claimed" };
  }

  const existing = await readResult(transaction, key);
  if (existing === null) {
    throw new Error(`合并幂等记录冲突但读不到首次结果：${key.mrId}`);
  }
  return { status: "duplicate", result: existing.resultJson, createdAt: existing.createdAt };
}

// 胜方在提交前把占位换成真正结果；返回影响行数，0 行表示这条幂等记录不是自己占的。
export async function settleMergeIdempotency(
  transaction: Transaction,
  input: MergeIdempotencyKey & { readonly result: Record<string, unknown> },
): Promise<number> {
  const rows = await transaction
    .update(mergeIdempotency)
    .set({ resultJson: input.result })
    .where(
      and(
        eq(mergeIdempotency.mrId, input.mrId),
        eq(mergeIdempotency.clientRequestId, input.clientRequestId),
      ),
    )
    .returning({ mrId: mergeIdempotency.mrId });
  return rows.length;
}

export async function getMergeIdempotency(
  executor: Executor,
  key: MergeIdempotencyKey,
): Promise<MergeIdempotencyRow | null> {
  const rows = await executor
    .select(idempotencyColumns)
    .from(mergeIdempotency)
    .where(
      and(
        eq(mergeIdempotency.mrId, key.mrId),
        eq(mergeIdempotency.clientRequestId, key.clientRequestId),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

// 02 §2：幂等记录只保留 24 小时，超期由后台清理，不能靠读时判过期（会让重放语义随时间抖动）。
export async function purgeMergeIdempotencyBefore(
  executor: Database,
  cutoff: Date,
): Promise<number> {
  const rows = await executor
    .delete(mergeIdempotency)
    .where(lt(mergeIdempotency.createdAt, cutoff))
    .returning({ mrId: mergeIdempotency.mrId });
  return rows.length;
}
