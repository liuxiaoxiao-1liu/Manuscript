import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import {
  APPROVED_PENDING_MERGE,
  APPROVED_SELF,
  CLOSED,
  IN_REVIEW_AWAITING_AUTHOR,
  IN_REVIEW_AWAITING_REVIEWER,
  MERGED,
  getMr,
  getMrForUpdate,
  transitionStatus,
  createMrRound,
  voidMrRound,
} from "@server/repositories";

import { connectTestDatabase, probeDatabase, reportSkip } from "./support/database";
import { cleanupPrefix, createPrefix, seedMrFixture, type MrFixture } from "./support/fixtures";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("MR 行锁与条件状态更新（02 §3 / 02 §5 锁序第二步）", () => {
  const prefix = createPrefix("mr-lock");
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    await cleanupPrefix(handle.db, prefix);
  });

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupPrefix(handle.db, prefix);
      await handle.pool.end();
    }
  });

  it("两个并发事务在同一 MR 上条件更新，只有一次生效", async () => {
    const fixture: MrFixture = await seedMrFixture(database().db, {
      prefix: `${prefix}-concurrent`,
      status: IN_REVIEW_AWAITING_REVIEWER,
    });
    const before = await getMr(database().db, fixture.mrId);
    if (before === null) {
      throw new Error("MR 未读到");
    }

    // 两个请求都拿着同一份「读取时状态」进入，各自在行锁内复检并尝试条件更新。
    const attempt = async (): Promise<number> =>
      database().db.transaction(async (tx) => {
        const locked = await getMrForUpdate(tx, fixture.mrId);
        if (locked === null) {
          throw new Error(`MR 行锁未读到行：${fixture.mrId}`);
        }
        return transitionStatus(tx, {
          mrId: fixture.mrId,
          expectedStatus: before.status,
          expectedRoundNumber: before.roundNumber,
          next: { status: IN_REVIEW_AWAITING_AUTHOR },
        });
      });

    const affected = await Promise.all([attempt(), attempt()]);
    expect(affected.reduce((sum, value) => sum + value, 0)).toBe(1);

    const after = await getMr(database().db, fixture.mrId);
    expect(after?.status).toBe(IN_REVIEW_AWAITING_AUTHOR);
    expect(after?.roundNumber).toBe(1);
  });

  it("两个不同迁移竞争同一期望状态时只有一个落地", async () => {
    const fixture = await seedMrFixture(database().db, {
      prefix: `${prefix}-race`,
      status: IN_REVIEW_AWAITING_REVIEWER,
    });
    const before = await getMr(database().db, fixture.mrId);
    if (before === null) {
      throw new Error("MR 未读到");
    }

    const attempt = async (
      status: typeof IN_REVIEW_AWAITING_AUTHOR | typeof APPROVED_PENDING_MERGE,
    ) =>
      database().db.transaction(async (tx) => {
        await getMrForUpdate(tx, fixture.mrId);
        return transitionStatus(tx, {
          mrId: fixture.mrId,
          expectedStatus: before.status,
          expectedRoundNumber: before.roundNumber,
          next: { status },
        });
      });

    const affected = await Promise.all([
      attempt(IN_REVIEW_AWAITING_AUTHOR),
      attempt(APPROVED_PENDING_MERGE),
    ]);
    expect(affected.reduce((sum, value) => sum + value, 0)).toBe(1);

    const after = await getMr(database().db, fixture.mrId);
    expect([IN_REVIEW_AWAITING_AUTHOR, APPROVED_PENDING_MERGE]).toContain(after?.status);
  });

  it("越状态调用返回 0 行且不改数据（非法路径）", async () => {
    const fixture = await seedMrFixture(database().db, {
      prefix: `${prefix}-illegal`,
      status: APPROVED_PENDING_MERGE,
    });

    const affected = await database().db.transaction(async (tx) =>
      transitionStatus(tx, {
        mrId: fixture.mrId,
        expectedStatus: APPROVED_SELF,
        expectedRoundNumber: 1,
        next: { status: MERGED },
      }),
    );
    expect(affected).toBe(0);

    const after = await getMr(database().db, fixture.mrId);
    expect(after?.status).toBe(APPROVED_PENDING_MERGE);
    expect(after?.closeReason).toBeNull();
  });

  it("轮次不匹配时条件更新不生效", async () => {
    const fixture = await seedMrFixture(database().db, {
      prefix: `${prefix}-round`,
      status: IN_REVIEW_AWAITING_AUTHOR,
      roundNumber: 2,
    });

    const affected = await database().db.transaction(async (tx) =>
      transitionStatus(tx, {
        mrId: fixture.mrId,
        expectedStatus: IN_REVIEW_AWAITING_AUTHOR,
        expectedRoundNumber: 1,
        next: { status: IN_REVIEW_AWAITING_REVIEWER },
      }),
    );
    expect(affected).toBe(0);

    const after = await getMr(database().db, fixture.mrId);
    expect(after?.roundNumber).toBe(2);
    expect(after?.status).toBe(IN_REVIEW_AWAITING_AUTHOR);
  });

  it("终态 MR 不接受任何迁移（01 §6 不变量 3 的持久化兜底）", async () => {
    const fixture = await seedMrFixture(database().db, {
      prefix: `${prefix}-terminal`,
      status: MERGED,
    });

    const affected = await database().db.transaction(async (tx) =>
      transitionStatus(tx, {
        mrId: fixture.mrId,
        expectedStatus: MERGED,
        expectedRoundNumber: 1,
        next: { status: CLOSED },
      }),
    );
    expect(affected).toBe(0);

    const after = await getMr(database().db, fixture.mrId);
    expect(after?.status).toBe(MERGED);
  });

  it("轮次原语：重复建同一轮次返回 null，作废只生效一次", async () => {
    const fixture = await seedMrFixture(database().db, {
      prefix: `${prefix}-round-primitive`,
      status: IN_REVIEW_AWAITING_AUTHOR,
      roundNumber: 2,
    });

    const created = await database().db.transaction(async (tx) =>
      createMrRound(tx, { id: `${fixture.mrId}-round-1`, mrId: fixture.mrId, roundNumber: 1 }),
    );
    expect(created?.roundNumber).toBe(1);

    const duplicate = await database().db.transaction(async (tx) =>
      createMrRound(tx, {
        id: `${fixture.mrId}-round-1-duplicate`,
        mrId: fixture.mrId,
        roundNumber: 1,
      }),
    );
    expect(duplicate).toBeNull();

    const firstVoid = await database().db.transaction(async (tx) =>
      voidMrRound(tx, { mrId: fixture.mrId, roundNumber: 1, voidedByEvent: "T9" }),
    );
    expect(firstVoid).toBe(1);

    const secondVoid = await database().db.transaction(async (tx) =>
      voidMrRound(tx, { mrId: fixture.mrId, roundNumber: 1, voidedByEvent: "T9" }),
    );
    expect(secondVoid).toBe(0);
  });
});
