import type {
  ClaimedOutboxRow,
  Database,
  MarkOutboxFailureInput,
} from "../server/repositories/index";
import {
  claimOutboxBatch,
  markOutboxAttemptFailed,
  markOutboxDelivered,
} from "../server/repositories/index";
import type { Logger } from "../server/observability/logger";

export interface OutboxDelivery {
  readonly id: string;
  readonly opId: string;
  readonly payload: Record<string, unknown>;
  readonly attempts: number;
}

export interface OutboxDispatchDeps {
  readonly db: Database;
  readonly deliver: (delivery: OutboxDelivery) => Promise<void>;
  readonly logger: Logger;
  readonly batchSize: number;
  readonly maxAttempts: number;
  readonly leaseMs: number;
  readonly backoffBaseMs: number;
  readonly maxBackoffExponent: number;
  // 优雅退出用：为 true 时本轮不再领取新行，已在手中的行仍然投递完。
  readonly shouldStop?: () => boolean;
}

export interface OutboxDispatchResult {
  readonly claimed: number;
  readonly delivered: number;
  readonly failed: number;
  readonly deadLettered: number;
}

const EMPTY_RESULT: OutboxDispatchResult = {
  claimed: 0,
  delivered: 0,
  failed: 0,
  deadLettered: 0,
};

function toDelivery(row: ClaimedOutboxRow): OutboxDelivery {
  return { id: row.id, opId: row.opId, payload: row.payload, attempts: row.attempts };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// 一轮派发：领取 → 逐条投递 → 成功消行 / 失败累加 attempts（到上限转 dead-letter）。
// 无定时器、无 sleep，依赖全部注入，便于测试与复用；两个 worker 同时调用由
// claimOutboxBatch 的 FOR UPDATE SKIP LOCKED 保证不重复领取（02 §6）。
export async function dispatchOutboxOnce(deps: OutboxDispatchDeps): Promise<OutboxDispatchResult> {
  if (deps.shouldStop?.() === true) {
    return EMPTY_RESULT;
  }

  const claimed = await claimOutboxBatch(deps.db, {
    limit: deps.batchSize,
    leaseMs: deps.leaseMs,
    backoffBaseMs: deps.backoffBaseMs,
    maxBackoffExponent: deps.maxBackoffExponent,
  });
  if (claimed.length === 0) {
    return EMPTY_RESULT;
  }

  let delivered = 0;
  let failed = 0;
  let deadLettered = 0;
  const failures: { opId: string; message: string }[] = [];

  for (const row of claimed) {
    try {
      await deps.deliver(toDelivery(row));
      if (await markOutboxDelivered(deps.db, row.id)) {
        delivered += 1;
      }
    } catch (error) {
      failed += 1;
      const inputs: MarkOutboxFailureInput = { id: row.id, maxAttempts: deps.maxAttempts };
      const state = await markOutboxAttemptFailed(deps.db, inputs);
      if (state?.dead === true) {
        deadLettered += 1;
      }
      failures.push({ opId: row.opId, message: errorMessage(error) });
    }
  }

  // 07 §4：禁止在循环里刷日志，失败聚合为一条，只带可定位的前若干条。
  if (failed > 0) {
    deps.logger.warn("outbox 投递失败", {
      failed,
      deadLettered,
      maxAttempts: deps.maxAttempts,
      failures: failures.slice(0, 5),
    });
  }

  return { claimed: claimed.length, delivered, failed, deadLettered };
}
