import { randomUUID } from "node:crypto";

import { lt, sql } from "drizzle-orm";

import { notificationOutbox } from "../../db/schema";
import type { Database, Transaction } from "./db-types";

export interface OutboxOp {
  readonly opId: string;
  readonly payload: Record<string, unknown>;
  readonly id?: string;
}

export interface EnqueuedOutboxOp {
  readonly id: string;
  readonly opId: string;
}

// 02 §6：outbox 与业务写在同一个事务里，所以这里只接受 Transaction。
// op_id 唯一索引保证「同一逻辑事件重放」不会入队两次，返回真正插入的行。
export async function enqueueOutbox(
  transaction: Transaction,
  ops: readonly OutboxOp[],
): Promise<EnqueuedOutboxOp[]> {
  if (ops.length === 0) {
    return [];
  }
  const values = ops.map((op) => ({
    id: op.id ?? randomUUID(),
    opId: op.opId,
    payload: op.payload,
  }));
  return transaction
    .insert(notificationOutbox)
    .values(values)
    .onConflictDoNothing({ target: notificationOutbox.opId })
    .returning({ id: notificationOutbox.id, opId: notificationOutbox.opId });
}

export interface ClaimOutboxBatchInput {
  readonly limit: number;
  readonly leaseMs: number;
  readonly backoffBaseMs: number;
  readonly maxBackoffExponent: number;
}

export interface ClaimedOutboxRow {
  readonly id: string;
  readonly opId: string;
  readonly payload: Record<string, unknown>;
  readonly attempts: number;
}

// 领取必须是一条语句完成「挑行 + 加锁 + 打领取时间戳」：
// 1) FOR UPDATE SKIP LOCKED 让多个 worker 之间互不阻塞、互不重复；
// 2) claimed_at 兼作租约，worker 崩在半路后由 leaseMs 到期重新可见；
// 3) attempts 参与退避，避免失败事件把队列打满（07 §5 指数退避 + 次数上限）。
export async function claimOutboxBatch(
  executor: Database,
  input: ClaimOutboxBatchInput,
): Promise<ClaimedOutboxRow[]> {
  const leaseSeconds = input.leaseMs / 1000;
  const backoffBaseSeconds = input.backoffBaseMs / 1000;
  const result = await executor.execute<{
    id: string;
    op_id: string;
    payload: Record<string, unknown>;
    attempts: number;
  }>(sql`
    WITH candidate AS (
      SELECT id
      FROM notification_outbox
      WHERE dead_at IS NULL
        AND delivered_at IS NULL
        AND (
          claimed_at IS NULL
          OR claimed_at <= now()
            - make_interval(secs => ${leaseSeconds}::double precision)
            - make_interval(secs => ${backoffBaseSeconds}::double precision)
              * power(2, least(attempts, ${input.maxBackoffExponent}::int))
        )
      ORDER BY created_at ASC, id ASC
      LIMIT ${input.limit}::int
      FOR UPDATE SKIP LOCKED
    )
    UPDATE notification_outbox AS target
    SET claimed_at = now()
    FROM candidate
    WHERE target.id = candidate.id
    RETURNING target.id AS id, target.op_id AS op_id, target.payload AS payload,
              target.attempts AS attempts
  `);
  return result.rows.map((row) => ({
    id: row.id,
    opId: row.op_id,
    payload: row.payload,
    attempts: row.attempts,
  }));
}

// 02 §6：投递成功写 delivered_at，不再被领取也不删除；保留 24 小时供命令幂等重放，
// 超期由维护任务 purgeDeliveredOutboxBefore 清理，避免投递后立即丢失重放标记。
export async function markOutboxDelivered(executor: Database, id: string): Promise<boolean> {
  const result = await executor.execute(sql`
    UPDATE notification_outbox
    SET delivered_at = now()
    WHERE id = ${id} AND dead_at IS NULL AND delivered_at IS NULL
  `);
  return (result.rowCount ?? 0) > 0;
}

// 02 §2 / §6：已投递行保留 24 小时后清理。
export async function purgeDeliveredOutboxBefore(
  executor: Database,
  cutoff: Date,
): Promise<number> {
  const rows = await executor
    .delete(notificationOutbox)
    .where(lt(notificationOutbox.deliveredAt, cutoff))
    .returning({ id: notificationOutbox.id });
  return rows.length;
}

// 02 §2 / §6：dead-letter 行保留 7 天供人工排查后清理。
export async function purgeDeadOutboxBefore(executor: Database, cutoff: Date): Promise<number> {
  const rows = await executor
    .delete(notificationOutbox)
    .where(lt(notificationOutbox.deadAt, cutoff))
    .returning({ id: notificationOutbox.id });
  return rows.length;
}

export interface MarkOutboxFailureInput {
  readonly id: string;
  readonly maxAttempts: number;
}

export interface OutboxFailureState {
  readonly attempts: number;
  readonly dead: boolean;
}

// 失败只累加 attempts 并释放租约，达到上限才落 dead_at（dead-letter）。
// 释放租约把 claimed_at 留作「上次尝试时间」，退避窗口由领取语句按 attempts 计算。
export async function markOutboxAttemptFailed(
  executor: Database,
  input: MarkOutboxFailureInput,
): Promise<OutboxFailureState | null> {
  const result = await executor.execute<{ attempts: number; dead: boolean }>(sql`
    UPDATE notification_outbox
    SET attempts = attempts + 1,
        dead_at = CASE WHEN attempts + 1 >= ${input.maxAttempts}::int THEN now() ELSE dead_at END,
        claimed_at = CASE WHEN attempts + 1 >= ${input.maxAttempts}::int THEN claimed_at ELSE now() END
    WHERE id = ${input.id} AND dead_at IS NULL
    RETURNING attempts, dead_at IS NOT NULL AS dead
  `);
  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  return { attempts: row.attempts, dead: row.dead };
}
