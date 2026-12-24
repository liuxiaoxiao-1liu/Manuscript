import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { notificationOutbox } from "@db/schema";
import type { OutboxDelivery } from "../../worker/outbox";
import { dispatchOutboxOnce } from "../../worker/outbox";
import { createLogger } from "@server/observability/logger";
import { claimOutboxBatch, markOutboxAttemptFailed } from "@server/repositories";
import { eq } from "drizzle-orm";

import {
  connectTestDatabase,
  acquireSerializationLock,
  probeDatabase,
  reportSkip,
} from "./support/database";
import { cleanupPrefix, countOutboxRows, createPrefix, seedOutboxOps } from "./support/fixtures";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const logger = createLogger("integration", "error");

// 失败重试用例需要「立即可再次领取」，因此租约与退避都压到 0；
// 并发领取用例必须使用真实租约，否则领取后立刻可被另一个 worker 再次领取。
const FAST_RETRY = { leaseMs: 0, backoffBaseMs: 0, maxBackoffExponent: 0 };
const REALISTIC_LEASE = { leaseMs: 30_000, backoffBaseMs: 0, maxBackoffExponent: 0 };

suite("outbox 领取、投递与死信（02 §6 / 07 §5）", () => {
  const prefix = createPrefix("outbox");
  let handle: DatabaseHandle | undefined;
  let release: (() => Promise<void>) | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    release = await acquireSerializationLock(handle);
    await cleanupPrefix(handle.db, "it-outbox-");
    await cleanupPrefix(handle.db, prefix);
  }, 30_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupPrefix(handle.db, prefix);
      await release?.();
      await handle.pool.end();
    }
  }, 30_000);

  it("两个 worker 并发派发不重复领取同一行", async () => {
    const runPrefix = `${prefix}-two-workers`;
    await seedOutboxOps(database().db, runPrefix, 6);

    const deliveredOpIds: string[] = [];
    const worker = () =>
      dispatchOutboxOnce({
        db: database().db,
        logger,
        batchSize: 6,
        maxAttempts: 3,
        ...REALISTIC_LEASE,
        deliver: async (delivery: OutboxDelivery) => {
          deliveredOpIds.push(delivery.opId);
        },
      });

    const [first, second] = await Promise.all([worker(), worker()]);
    const mine = deliveredOpIds.filter((opId) => opId.startsWith(runPrefix));

    expect(mine).toHaveLength(6);
    expect(new Set(mine).size).toBe(6);
    expect(first.claimed + second.claimed).toBe(6);
    // 投递成功保留行并写 delivered_at，不再被领取；重复派发不会再次投递。
    expect(await countOutboxRows(database().db, runPrefix)).toBe(6);
    const rows = await database()
      .db.select({ deliveredAt: notificationOutbox.deliveredAt })
      .from(notificationOutbox)
      .where(eq(notificationOutbox.opId, mine[0] ?? ""));
    expect(rows[0]?.deliveredAt).not.toBeNull();
  });

  it("投递成功后写 delivered_at 保留行，重复派发不再投递", async () => {
    const runPrefix = `${prefix}-success`;
    await seedOutboxOps(database().db, runPrefix, 1);

    let calls = 0;
    const deps = {
      db: database().db,
      logger,
      batchSize: 5,
      maxAttempts: 3,
      ...FAST_RETRY,
      deliver: async () => {
        calls += 1;
      },
    };

    const first = await dispatchOutboxOnce(deps);
    expect(first).toEqual({ claimed: 1, delivered: 1, failed: 0, deadLettered: 0 });
    expect(calls).toBe(1);
    expect(await countOutboxRows(database().db, runPrefix)).toBe(1);
    const rows = await database()
      .db.select({ deliveredAt: notificationOutbox.deliveredAt })
      .from(notificationOutbox)
      .where(eq(notificationOutbox.opId, `${runPrefix}-op-0`));
    expect(rows[0]?.deliveredAt).not.toBeNull();

    const second = await dispatchOutboxOnce(deps);
    expect(second.claimed).toBe(0);
    expect(calls).toBe(1);
  });

  it("失败累加 attempts，达到上限后 dead-letter 且不再领取", async () => {
    const runPrefix = `${prefix}-dead`;
    const [opId] = await seedOutboxOps(database().db, runPrefix, 1);
    if (opId === undefined) {
      throw new Error("未生成 outbox 行");
    }

    const deps = {
      db: database().db,
      logger,
      batchSize: 5,
      maxAttempts: 3,
      ...FAST_RETRY,
      deliver: async () => {
        throw new Error("下游不可用");
      },
    };

    const first = await dispatchOutboxOnce(deps);
    expect(first.failed).toBe(1);
    expect(first.deadLettered).toBe(0);

    const second = await dispatchOutboxOnce(deps);
    expect(second.failed).toBe(1);
    expect(second.deadLettered).toBe(0);

    const third = await dispatchOutboxOnce(deps);
    expect(third.failed).toBe(1);
    expect(third.deadLettered).toBe(1);

    const rows = await database()
      .db.select({ attempts: notificationOutbox.attempts, deadAt: notificationOutbox.deadAt })
      .from(notificationOutbox)
      .where(eq(notificationOutbox.opId, opId));
    expect(rows[0]?.attempts).toBe(3);
    expect(rows[0]?.deadAt).not.toBeNull();

    const fourth = await dispatchOutboxOnce(deps);
    expect(fourth.claimed).toBe(0);
  });

  it("退避窗口内不重复领取同一条失败事件", async () => {
    const runPrefix = `${prefix}-backoff`;
    const [opId] = await seedOutboxOps(database().db, runPrefix, 1);
    if (opId === undefined) {
      throw new Error("未生成 outbox 行");
    }

    const claimInput = { limit: 5, leaseMs: 0, backoffBaseMs: 60_000, maxBackoffExponent: 3 };
    const firstClaim = await claimOutboxBatch(database().db, claimInput);
    expect(firstClaim.map((row) => row.opId)).toEqual([opId]);
    const claimedRow = firstClaim[0];
    if (claimedRow === undefined) {
      throw new Error("未领取到 outbox 行");
    }

    const state = await markOutboxAttemptFailed(database().db, {
      id: claimedRow.id,
      maxAttempts: 5,
    });
    expect(state?.attempts).toBe(1);
    expect(state?.dead).toBe(false);

    const secondClaim = await claimOutboxBatch(database().db, claimInput);
    expect(secondClaim).toHaveLength(0);
  });

  it("优雅退出时 stop 标记为真则本轮不领取", async () => {
    const runPrefix = `${prefix}-stop`;
    await seedOutboxOps(database().db, runPrefix, 1);

    const result = await dispatchOutboxOnce({
      db: database().db,
      logger,
      batchSize: 5,
      maxAttempts: 3,
      ...FAST_RETRY,
      shouldStop: () => true,
      deliver: async () => undefined,
    });

    expect(result.claimed).toBe(0);
    expect(await countOutboxRows(database().db, runPrefix)).toBe(1);
  });
});
