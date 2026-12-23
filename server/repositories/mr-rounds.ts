import { and, eq, isNull } from "drizzle-orm";

import type { TransitionId } from "../../contracts/enums";
import { mergeRequestRounds } from "../../db/schema";
import type { Executor, Transaction } from "./db-types";

const roundColumns = {
  id: mergeRequestRounds.id,
  mrId: mergeRequestRounds.mrId,
  roundNumber: mergeRequestRounds.roundNumber,
  baseRevisionInternal: mergeRequestRounds.baseRevisionInternal,
  headRevisionInternal: mergeRequestRounds.headRevisionInternal,
  createdAt: mergeRequestRounds.createdAt,
  voidedAt: mergeRequestRounds.voidedAt,
  voidedByEvent: mergeRequestRounds.voidedByEvent,
} as const;

export type MrRoundRow = Pick<typeof mergeRequestRounds.$inferSelect, keyof typeof roundColumns>;

export interface CreateMrRoundInput {
  readonly id: string;
  readonly mrId: string;
  readonly roundNumber: number;
  readonly baseRevisionInternal?: string | null;
  readonly headRevisionInternal?: string | null;
}

// 02 §2：唯一 (mr_id, round_number)。重复提交或并发重试重复建同一轮次时返回 null，
// 由 service 决定是否视为幂等，仓储不抛 5xx（07 §15 冲突时返回已有记录）。
export async function createMrRound(
  transaction: Transaction,
  input: CreateMrRoundInput,
): Promise<MrRoundRow | null> {
  const values: typeof mergeRequestRounds.$inferInsert = {
    id: input.id,
    mrId: input.mrId,
    roundNumber: input.roundNumber,
  };
  if (input.baseRevisionInternal !== undefined) {
    values.baseRevisionInternal = input.baseRevisionInternal;
  }
  if (input.headRevisionInternal !== undefined) {
    values.headRevisionInternal = input.headRevisionInternal;
  }
  const rows = await transaction
    .insert(mergeRequestRounds)
    .values(values)
    .onConflictDoNothing({
      target: [mergeRequestRounds.mrId, mergeRequestRounds.roundNumber],
    })
    .returning(roundColumns);
  return rows[0] ?? null;
}

// 02 §2.1.7：冲突面板按 MR 当前轮次定位轮次行，读取评审基线。
export async function getMrRound(
  executor: Executor,
  input: { readonly mrId: string; readonly roundNumber: number },
): Promise<MrRoundRow | null> {
  const rows = await executor
    .select(roundColumns)
    .from(mergeRequestRounds)
    .where(
      and(
        eq(mergeRequestRounds.mrId, input.mrId),
        eq(mergeRequestRounds.roundNumber, input.roundNumber),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

// 作废历史轮次（T9 / T16 / T18）：voided_at IS NULL 条件让重复作废返回 0 行。
export async function voidMrRound(
  transaction: Transaction,
  input: {
    readonly mrId: string;
    readonly roundNumber: number;
    readonly voidedByEvent: TransitionId;
  },
): Promise<number> {
  const rows = await transaction
    .update(mergeRequestRounds)
    .set({ voidedAt: new Date(), voidedByEvent: input.voidedByEvent })
    .where(
      and(
        eq(mergeRequestRounds.mrId, input.mrId),
        eq(mergeRequestRounds.roundNumber, input.roundNumber),
        isNull(mergeRequestRounds.voidedAt),
      ),
    )
    .returning({ id: mergeRequestRounds.id });
  return rows.length;
}
