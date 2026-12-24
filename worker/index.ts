import { existsSync } from "node:fs";

import { createDatabase } from "../db/client";
import { getConfig } from "../server/config/index";
import { createLogger } from "../server/observability/logger";
import type { OutboxDelivery } from "./outbox";
import { dispatchOutboxOnce } from "./outbox";
import {
  computeMergeIdempotencyCutoff,
  computeOutboxCutoffs,
  DEFAULT_MAINTENANCE_INTERVAL_MS,
  isMaintenanceDue,
  purgeExpiredMergeIdempotency,
  purgeExpiredOutbox,
} from "./maintenance";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const config = getConfig();
const logger = createLogger("worker", config.LOG_LEVEL);
const { pool, db } = createDatabase(config.DATABASE_URL, config.WORKER_DB_POOL_MAX);

// 契约未定义「投递租约」与「退避基数」这两个旋钮，当前从轮询间隔推导；
// 需要在配置层显式化，已登记为文档回写项（见交付说明）。
const OUTBOX_LEASE_MS = Math.max(config.WORKER_POLL_INTERVAL_MS * 10, 30_000);
const OUTBOX_BACKOFF_BASE_MS = config.WORKER_POLL_INTERVAL_MS * 5;
const OUTBOX_MAX_BACKOFF_EXPONENT = 5;
const MAINTENANCE_INTERVAL_MS = DEFAULT_MAINTENANCE_INTERVAL_MS;

function readEventType(payload: Record<string, unknown>): string {
  const value = payload.eventType;
  return typeof value === "string" ? value : "unspecified";
}

// 应用内通知已在业务事务里落库（02 §6），outbox 只承载需要重试的外部投递。
// 外部通道未接入前，投递动作只留 debug 事实，避免「行被删掉且没人知道发过什么」。
async function deliverOutboxEvent(delivery: OutboxDelivery): Promise<void> {
  logger.debug("outbox 事件投递", {
    opId: delivery.opId,
    eventType: readEventType(delivery.payload),
    attempts: delivery.attempts,
  });
}

let stopping = false;
let timer: NodeJS.Timeout | undefined;
let inFlight: Promise<void> | undefined;
let lastMaintenanceAt: number | undefined;

async function runDispatchRound(): Promise<void> {
  try {
    const result = await dispatchOutboxOnce({
      db,
      deliver: deliverOutboxEvent,
      logger,
      batchSize: config.OUTBOX_BATCH_SIZE,
      maxAttempts: config.OUTBOX_MAX_ATTEMPTS,
      leaseMs: OUTBOX_LEASE_MS,
      backoffBaseMs: OUTBOX_BACKOFF_BASE_MS,
      maxBackoffExponent: OUTBOX_MAX_BACKOFF_EXPONENT,
      shouldStop: () => stopping,
    });
    if (result.claimed > 0) {
      logger.info("outbox 派发完成", {
        claimed: result.claimed,
        delivered: result.delivered,
        failed: result.failed,
        deadLettered: result.deadLettered,
      });
    }
  } catch (error) {
    // 07 §4：保留原始 cause 上抛到日志，不把数据库错误吞成静默成功。
    logger.error("outbox 派发失败", {
      error: error instanceof Error ? error.message : String(error),
      cause: error instanceof Error ? error.cause : undefined,
    });
  }
}

async function runMaintenanceRound(): Promise<void> {
  try {
    const now = new Date();
    const purgeBefore = computeMergeIdempotencyCutoff(now);
    await purgeExpiredMergeIdempotency({ db, logger }, purgeBefore);
    await purgeExpiredOutbox({ db, logger }, computeOutboxCutoffs(now));
  } catch (error) {
    // 07 §4：保留原始 cause 上抛到日志，不把清理失败吞成静默成功。
    logger.error("维护任务清理失败", {
      error: error instanceof Error ? error.message : String(error),
      cause: error instanceof Error ? error.cause : undefined,
    });
  }
}

async function runRound(): Promise<void> {
  await runDispatchRound();
  if (stopping) {
    return;
  }
  const now = Date.now();
  if (isMaintenanceDue(lastMaintenanceAt, now, MAINTENANCE_INTERVAL_MS)) {
    lastMaintenanceAt = now;
    await runMaintenanceRound();
  }
}

async function tick(): Promise<void> {
  if (stopping) {
    return;
  }
  inFlight = runRound();
  await inFlight;
  inFlight = undefined;
  if (stopping) {
    return;
  }
  timer = setTimeout(() => void tick(), config.WORKER_POLL_INTERVAL_MS);
}

// 07 §5：收到信号后停止领取、等本轮投递结束、关闭连接池，再退出。
async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (stopping) {
    return;
  }
  stopping = true;
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
  logger.info("worker 收到退出信号", { signal });
  await inFlight;
  await pool.end();
  logger.info("worker 已停止", {});
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

await pool.query("select 1");
logger.info("worker 已启动", {
  pollIntervalMs: config.WORKER_POLL_INTERVAL_MS,
  batchSize: config.OUTBOX_BATCH_SIZE,
  maxAttempts: config.OUTBOX_MAX_ATTEMPTS,
  leaseMs: OUTBOX_LEASE_MS,
  backoffBaseMs: OUTBOX_BACKOFF_BASE_MS,
  maintenanceIntervalMs: MAINTENANCE_INTERVAL_MS,
});
void tick();
