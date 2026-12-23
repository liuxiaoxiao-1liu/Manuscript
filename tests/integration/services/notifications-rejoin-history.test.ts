/**
 * 同角色重新加入后历史项目类通知不恢复（01 §5.2、02 §10）。
 *
 * 解除事件表独立保留 removed_at；重新加入走「清 project_member.removed_at」的同角色路径，
 * 历史项目类通知仍隐藏、账号级通知始终可见、重新加入后新产生的通知可见。
 * 07 §10：每个用例自建独立前缀与数据并清理，不依赖执行顺序。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { memberRemovalEvents } from "@db/schema";
import { AUTHOR_ROLE, clearMemberRemovalMark } from "@server/repositories";
import { listNotifications } from "@server/services";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  MERGE_REQUEST_RESOURCE,
  NOTIFICATION_NOW,
  PROJECT_RESOURCE,
} from "./support/notification-seed";
import {
  atSeconds,
  cleanupServicePrefix,
  createServicePrefix,
  EVENT_MEMBER_REMOVED,
  EVENT_MERGED,
  seedNotificationRows,
  seedScenario,
  type ScenarioIds,
} from "./support/read-fixtures";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

interface RejoinFixture {
  readonly prefix: string;
  readonly scenario: ScenarioIds;
}

suite("通知可见性：同角色重新加入后历史项目类通知仍隐藏", () => {
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  const deps = () => ({ executor: database().db, now: NOTIFICATION_NOW });

  async function seedRemovedHistory(label: string): Promise<RejoinFixture> {
    const prefix = createServicePrefix(`notify-rejoin-history-${label}`);
    const scenario = await seedScenario(database().db, prefix);
    await database()
      .db.insert(memberRemovalEvents)
      .values({
        id: `${prefix}-removal-event`,
        projectId: scenario.projectId,
        userId: scenario.removedId,
        removedAt: atSeconds(20),
        createdAt: atSeconds(20),
      });
    await seedNotificationRows(database().db, [
      {
        id: `${prefix}-n-history`,
        userId: scenario.removedId,
        projectId: scenario.projectId,
        eventType: EVENT_MERGED,
        resourceType: MERGE_REQUEST_RESOURCE,
        resourceId: scenario.mrMerged,
        occurredAt: atSeconds(10),
        read: false,
        permanent: true,
      },
      {
        id: `${prefix}-n-account`,
        userId: scenario.removedId,
        projectId: null,
        eventType: EVENT_MEMBER_REMOVED,
        resourceType: PROJECT_RESOURCE,
        resourceId: scenario.projectId,
        occurredAt: atSeconds(25),
        read: false,
        permanent: true,
      },
    ]);
    return { prefix, scenario };
  }

  async function clearRemovedMark(scenario: ScenarioIds): Promise<void> {
    await database().db.transaction(async (transaction) => {
      await clearMemberRemovalMark(transaction, {
        projectId: scenario.projectId,
        userId: scenario.removedId,
        role: AUTHOR_ROLE,
      });
    });
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
  }, 60_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await handle.pool.end();
    }
  }, 60_000);

  it("移除状态：历史项目类通知隐藏，unread_count 只剩账号级 1 条", async () => {
    const { prefix, scenario } = await seedRemovedHistory("removed");
    try {
      const page = await listNotifications(scenario.removedId, {}, deps());

      expect(page.total).toBe(1);
      expect(page.items.map((item) => item.notification_id)).toEqual([`${prefix}-n-account`]);
      expect(page.items[0]?.project_id).toBeNull();
      expect(page.unread_count).toBe(1);
    } finally {
      await cleanupServicePrefix(database().db, prefix);
    }
  });

  it("同角色重新加入（清 removed_at）：历史项目类通知仍隐藏，unread_count 仍为 1", async () => {
    const { prefix, scenario } = await seedRemovedHistory("rejoin");
    try {
      await clearRemovedMark(scenario);

      const page = await listNotifications(scenario.removedId, {}, deps());

      expect(page.total).toBe(1);
      expect(page.items.map((item) => item.notification_id)).toEqual([`${prefix}-n-account`]);
      expect(page.items[0]?.project_id).toBeNull();
      expect(page.unread_count).toBe(1);
    } finally {
      await cleanupServicePrefix(database().db, prefix);
    }
  });

  it("重新加入后新产生的项目类通知可见，账号级通知始终可见", async () => {
    const { prefix, scenario } = await seedRemovedHistory("after-rejoin");
    try {
      await clearRemovedMark(scenario);
      await seedNotificationRows(database().db, [
        {
          id: `${prefix}-n-after-rejoin`,
          userId: scenario.removedId,
          projectId: scenario.projectId,
          eventType: EVENT_MERGED,
          resourceType: MERGE_REQUEST_RESOURCE,
          resourceId: scenario.mrMerged,
          occurredAt: atSeconds(40),
          read: true,
          permanent: true,
        },
      ]);

      const page = await listNotifications(scenario.removedId, {}, deps());
      const ids = page.items.map((item) => item.notification_id);

      expect(ids).toContain(`${prefix}-n-after-rejoin`);
      expect(ids).toContain(`${prefix}-n-account`);
      expect(ids).not.toContain(`${prefix}-n-history`);
      expect(page.total).toBe(2);
      expect(page.unread_count).toBe(1);
    } finally {
      await cleanupServicePrefix(database().db, prefix);
    }
  });
});
