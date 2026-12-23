import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { EVENT_TYPE, MR_STATUS } from "@contracts/enums";
import type { NotificationInsert } from "@server/repositories";
import {
  countUnreadNotifications,
  markNotificationRead,
  publishNotificationBatch,
} from "@server/repositories";

import {
  acquireSerializationLock,
  connectTestDatabase,
  probeDatabase,
  reportSkip,
} from "./support/database";
import {
  cleanupPrefix,
  countNotificationsForProject,
  countOutboxRows,
  createPrefix,
  seedMrFixture,
} from "./support/fixtures";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const MERGED_EVENT = EVENT_TYPE[7];
const MERGED_STATUS = MR_STATUS[6];

suite("通知与 outbox 同事务写入（02 §6）", () => {
  const prefix = createPrefix("notify");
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
    await cleanupPrefix(handle.db, "it-notify-");
    await cleanupPrefix(handle.db, prefix);
  }, 30_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupPrefix(handle.db, prefix);
      await release?.();
      await handle.pool.end();
    }
  }, 30_000);

  function buildNotification(
    projectId: string,
    recipientId: string,
    resourceId: string,
  ): NotificationInsert {
    return {
      id: `${projectId}-notification`,
      userId: recipientId,
      projectId,
      eventType: MERGED_EVENT,
      resourceType: "merge_request",
      resourceId,
      permanent: true,
    };
  }

  it("提交后通知与 outbox 同时可见，且未读数按收件人计算", async () => {
    const fixture = await seedMrFixture(database().db, {
      prefix: `${prefix}-commit`,
      status: MERGED_STATUS,
    });

    const outcome = await database().db.transaction(async (tx) =>
      publishNotificationBatch(tx, {
        notifications: [buildNotification(fixture.projectId, fixture.ownerId, fixture.mrId)],
        outbox: [
          {
            opId: `${fixture.projectId}-op-merged`,
            payload: {
              eventType: MERGED_EVENT,
              notificationId: `${fixture.projectId}-notification`,
            },
          },
        ],
      }),
    );

    expect(outcome).toEqual({ notifications: 1, outboxInserted: 1 });
    expect(await countNotificationsForProject(database().db, fixture.projectId)).toBe(1);
    expect(await countOutboxRows(database().db, fixture.projectId)).toBe(1);
    expect(await countUnreadNotifications(database().db, fixture.ownerId)).toBe(1);
    expect(await countUnreadNotifications(database().db, fixture.reviewerId)).toBe(0);
  });

  it("事务回滚时通知与 outbox 都不落库", async () => {
    const fixture = await seedMrFixture(database().db, {
      prefix: `${prefix}-rollback`,
      status: MERGED_STATUS,
    });

    await expect(
      database().db.transaction(async (tx) => {
        await publishNotificationBatch(tx, {
          notifications: [buildNotification(fixture.projectId, fixture.ownerId, fixture.mrId)],
          outbox: [
            {
              opId: `${fixture.projectId}-op-merged`,
              payload: { eventType: MERGED_EVENT },
            },
          ],
        });
        throw new Error("模拟后续写入失败");
      }),
    ).rejects.toThrow("模拟后续写入失败");

    expect(await countNotificationsForProject(database().db, fixture.projectId)).toBe(0);
    expect(await countOutboxRows(database().db, fixture.projectId)).toBe(0);
  });

  it("同一 op_id 重复入队只保留一行", async () => {
    const fixture = await seedMrFixture(database().db, {
      prefix: `${prefix}-dedupe`,
      status: MERGED_STATUS,
    });
    const opId = `${fixture.projectId}-op-merged`;
    const payload = { eventType: MERGED_EVENT };

    const first = await database().db.transaction(async (tx) =>
      publishNotificationBatch(tx, { notifications: [], outbox: [{ opId, payload }] }),
    );
    const second = await database().db.transaction(async (tx) =>
      publishNotificationBatch(tx, { notifications: [], outbox: [{ opId, payload }] }),
    );

    expect(first.outboxInserted).toBe(1);
    expect(second.outboxInserted).toBe(0);
    expect(await countOutboxRows(database().db, fixture.projectId)).toBe(1);
  });

  it("标记已读只作用于本人通知（07 §7 对象级授权）", async () => {
    const fixture = await seedMrFixture(database().db, {
      prefix: `${prefix}-read`,
      status: MERGED_STATUS,
    });
    const notificationId = `${fixture.projectId}-notification`;

    await database().db.transaction(async (tx) =>
      publishNotificationBatch(tx, {
        notifications: [
          {
            ...buildNotification(fixture.projectId, fixture.ownerId, fixture.mrId),
            id: notificationId,
          },
        ],
        outbox: [],
      }),
    );

    const foreign = await database().db.transaction(async (tx) =>
      markNotificationRead(tx, { notificationId, userId: fixture.reviewerId }),
    );
    expect(foreign).toBe(0);
    expect(await countUnreadNotifications(database().db, fixture.ownerId)).toBe(1);

    const own = await database().db.transaction(async (tx) =>
      markNotificationRead(tx, { notificationId, userId: fixture.ownerId }),
    );
    expect(own).toBe(1);
    expect(await countUnreadNotifications(database().db, fixture.ownerId)).toBe(0);
  });
});
