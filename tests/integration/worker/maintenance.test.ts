import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";

import type { DatabaseHandle } from "@db/client";
import { mergeIdempotency } from "@db/schema";
import { createLogger } from "@server/observability/logger";
import { APPROVED_PENDING_MERGE } from "@server/repositories";

import { purgeExpiredMergeIdempotency } from "../../../worker/maintenance";
import { cleanupPrefix, createPrefix, seedMrFixture, type MrFixture } from "../support/fixtures";
import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const logger = createLogger("integration", "error");

suite("worker 清理过期 merge_idempotency（02 §2、07 §5）", () => {
  const prefix = createPrefix("worker-maintenance");
  // 用远古截止点隔离全局删除，避免误删其它并发测试刚写入的幂等记录。
  const cutoff = new Date("2000-01-01T00:00:00.000Z");
  let handle: DatabaseHandle | undefined;
  let fixture: MrFixture | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  async function remainingRequestIds(mrId: string): Promise<string[]> {
    const rows = await database()
      .db.select({ clientRequestId: mergeIdempotency.clientRequestId })
      .from(mergeIdempotency)
      .where(eq(mergeIdempotency.mrId, mrId));
    return rows.map((row) => row.clientRequestId).sort();
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    await cleanupPrefix(handle.db, prefix);
    fixture = await seedMrFixture(handle.db, {
      prefix,
      status: APPROVED_PENDING_MERGE,
    });
    const mrId = fixture.mrId;
    await handle.db.insert(mergeIdempotency).values([
      {
        mrId,
        clientRequestId: `${prefix}-expired`,
        resultJson: { status: "merged" },
        createdAt: new Date(cutoff.getTime() - 1),
      },
      {
        mrId,
        clientRequestId: `${prefix}-boundary`,
        resultJson: { status: "merged" },
        createdAt: new Date(cutoff.getTime()),
      },
      {
        mrId,
        clientRequestId: `${prefix}-fresh`,
        resultJson: { status: "merged" },
        createdAt: new Date(cutoff.getTime() + 1),
      },
    ]);
  }, 30_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupPrefix(handle.db, prefix);
      await handle.pool.end();
    }
  }, 30_000);

  it("只删除早于截止点的行，恰好截止点的行保留；重复调用返回 0", async () => {
    const mrId = fixture?.mrId;
    if (mrId === undefined) {
      throw new Error("未生成 MR 夹具");
    }

    const first = await purgeExpiredMergeIdempotency({ db: database().db, logger }, cutoff);
    expect(first).toBe(1);
    expect(await remainingRequestIds(mrId)).toEqual([`${prefix}-boundary`, `${prefix}-fresh`]);

    const second = await purgeExpiredMergeIdempotency({ db: database().db, logger }, cutoff);
    expect(second).toBe(0);
    expect(await remainingRequestIds(mrId)).toEqual([`${prefix}-boundary`, `${prefix}-fresh`]);

    const boundary = await database()
      .db.select({ mrId: mergeIdempotency.mrId })
      .from(mergeIdempotency)
      .where(
        and(
          eq(mergeIdempotency.mrId, mrId),
          eq(mergeIdempotency.clientRequestId, `${prefix}-boundary`),
        ),
      );
    expect(boundary).toHaveLength(1);
  });
});
