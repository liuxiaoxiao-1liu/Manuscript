import { randomUUID } from "node:crypto";

import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";

import { paragraphs } from "../../db/schema";
import type { Transaction } from "./db-types";

export interface AllocateParagraphIdsInput {
  readonly projectId: string;
  readonly count: number;
}

// 02 §2.1.5：新段落与来源行同事务落库，ID 生成后永不回收（02 §2.1.6）。
export async function allocateParagraphIds(
  transaction: Transaction,
  input: AllocateParagraphIdsInput,
): Promise<string[]> {
  if (!Number.isInteger(input.count) || input.count < 0) {
    throw new RangeError(`count 必须是非负整数：${input.count}`);
  }
  if (input.count === 0) {
    return [];
  }
  const ids = Array.from({ length: input.count }, () => randomUUID());
  await transaction.insert(paragraphs).values(
    ids.map((id) => ({
      id,
      projectId: input.projectId,
    })),
  );
  return ids;
}

export interface TombstoneStateInput {
  readonly paragraphId: string;
  readonly isTombstone: boolean;
}

export interface ApplyTombstoneStatesInput {
  readonly projectId: string;
  readonly states: readonly TombstoneStateInput[];
}

// 02 §2.1.6：tombstoned_at 是当前主干快照的派生列，按新快照批量置位或清空；
// 这里只更新标记，不删行，段落 ID 才能保持不变。
export async function applyTombstoneStates(
  transaction: Transaction,
  input: ApplyTombstoneStatesInput,
): Promise<number> {
  const tombstoneIds = input.states
    .filter((state) => state.isTombstone)
    .map((state) => state.paragraphId);
  const activeIds = input.states
    .filter((state) => !state.isTombstone)
    .map((state) => state.paragraphId);
  const now = new Date();
  let affected = 0;

  if (tombstoneIds.length > 0) {
    const rows = await transaction
      .update(paragraphs)
      .set({ tombstonedAt: now })
      .where(
        and(
          eq(paragraphs.projectId, input.projectId),
          inArray(paragraphs.id, tombstoneIds),
          isNull(paragraphs.tombstonedAt),
        ),
      )
      .returning({ id: paragraphs.id });
    affected += rows.length;
  }

  if (activeIds.length > 0) {
    const rows = await transaction
      .update(paragraphs)
      .set({ tombstonedAt: null })
      .where(
        and(
          eq(paragraphs.projectId, input.projectId),
          inArray(paragraphs.id, activeIds),
          isNotNull(paragraphs.tombstonedAt),
        ),
      )
      .returning({ id: paragraphs.id });
    affected += rows.length;
  }

  return affected;
}
