import type { Database } from "../server/repositories/index";
import {
  purgeDeadOutboxBefore,
  purgeDeliveredOutboxBefore,
  purgeMergeIdempotencyBefore,
} from "../server/repositories/index";
import type { Logger } from "../server/observability/logger";

// 02 §2：merge_idempotency 只保留 24 小时，超期由后台清理。
export const MERGE_IDEMPOTENCY_RETENTION_MS = 24 * 60 * 60 * 1000;
// 02 §2 / §6：已投递 outbox 行保留 24 小时供命令幂等重放，dead-letter 行保留 7 天供人工排查。
export const OUTBOX_DELIVERED_RETENTION_MS = 24 * 60 * 60 * 1000;
export const OUTBOX_DEAD_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
// 清理频率与 outbox 轮询解耦：轮询是秒级，清理按小时级固定间隔即可。
export const DEFAULT_MAINTENANCE_INTERVAL_MS = 60 * 60 * 1000;

export type PurgeExecutor = (executor: Database, cutoff: Date) => Promise<number>;

export interface MaintenanceDeps {
  readonly db: Database;
  readonly logger: Logger;
  readonly purge?: PurgeExecutor;
}

// 严格小于语义由仓储层 purgeMergeIdempotencyBefore 的 lt 保证：
// createdAt 恰好等于 cutoff 的记录不算超期，保留。
export function computeMergeIdempotencyCutoff(
  now: Date,
  retentionMs: number = MERGE_IDEMPOTENCY_RETENTION_MS,
): Date {
  return new Date(now.getTime() - retentionMs);
}

// 固定间隔调度判定：首次立即执行，之后间隔达到才执行，避免在轮询里反复打库。
export function isMaintenanceDue(
  lastRunAt: number | undefined,
  now: number,
  intervalMs: number = DEFAULT_MAINTENANCE_INTERVAL_MS,
): boolean {
  return lastRunAt === undefined || now - lastRunAt >= intervalMs;
}

export async function purgeExpiredMergeIdempotency(
  deps: MaintenanceDeps,
  purgeBefore: Date,
): Promise<number> {
  const purge = deps.purge ?? purgeMergeIdempotencyBefore;
  const deleted = await purge(deps.db, purgeBefore);
  // 07 §4：结构化字段只带删除行数与截止时刻，不带记录内容或任何凭据类字段。
  deps.logger.info("merge_idempotency 过期记录清理完成", {
    deleted,
    purgeBefore: purgeBefore.toISOString(),
  });
  return deleted;
}

export interface OutboxPurgeResult {
  readonly deliveredDeleted: number;
  readonly deadDeleted: number;
}

export function computeOutboxCutoffs(
  now: Date,
  deliveredRetentionMs: number = OUTBOX_DELIVERED_RETENTION_MS,
  deadRetentionMs: number = OUTBOX_DEAD_RETENTION_MS,
): { readonly deliveredBefore: Date; readonly deadBefore: Date } {
  return {
    deliveredBefore: new Date(now.getTime() - deliveredRetentionMs),
    deadBefore: new Date(now.getTime() - deadRetentionMs),
  };
}

export async function purgeExpiredOutbox(
  deps: MaintenanceDeps,
  cutoffs: { readonly deliveredBefore: Date; readonly deadBefore: Date },
): Promise<OutboxPurgeResult> {
  const deliveredDeleted = await purgeDeliveredOutboxBefore(deps.db, cutoffs.deliveredBefore);
  const deadDeleted = await purgeDeadOutboxBefore(deps.db, cutoffs.deadBefore);
  deps.logger.info("outbox 过期记录清理完成", {
    deliveredDeleted,
    deadDeleted,
    deliveredBefore: cutoffs.deliveredBefore.toISOString(),
    deadBefore: cutoffs.deadBefore.toISOString(),
  });
  return { deliveredDeleted, deadDeleted };
}
