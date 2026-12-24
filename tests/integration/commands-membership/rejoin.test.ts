/**
 * 被移除者重新加入同一项目（01 §5.2、02 §10）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { branches, notifications, projectMembers } from "@db/schema";
import { EVENT_TYPE, MR_STATUS } from "@contracts/enums";
import { and, eq } from "drizzle-orm";

import { filterVisibleNotifications, isNotificationVisible } from "@server/domain";
import type { NotificationRecord } from "@server/domain";
import {
  acceptInvitation,
  createInvitation,
  removeMember,
} from "@server/services/commands/membership";
import { listNotifications } from "@server/services";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  atSeconds,
  cleanupCommandPrefix,
  createCommandPrefix,
  listAllNotificationsForUser,
  seedBranch,
  seedMr,
  seedProject,
} from "./support/fixtures";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const STATUS_PENDING = MR_STATUS[0];
const EVENT_MR_CREATED = EVENT_TYPE[0];
const EVENT_INVITATION_SENT = EVENT_TYPE[11];
const EVENT_MEMBER_REMOVED = EVENT_TYPE[13];

suite("被移除者重新加入", () => {
  const prefixes: string[] = [];
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
  }, 30_000);

  afterAll(async () => {
    if (handle !== undefined) {
      for (const prefix of prefixes) {
        await cleanupCommandPrefix(handle.db, prefix);
      }
      await handle.pool.end();
    }
  }, 60_000);

  it("重新加入：分支标记清除、角色不重复建行，历史项目类通知按 02 §10 不恢复且只剩账号级未读", async () => {
    const prefix = createCommandPrefix("rejoin");
    prefixes.push(prefix);
    const fixture = await seedProject(database().db, prefix);
    const branchId = `${fixture.prefix}-branch`;
    const mrId = `${fixture.prefix}-mr`;
    await seedBranch(database().db, {
      id: branchId,
      projectId: fixture.projectId,
      ownerId: fixture.authorId,
    });
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId,
      status: STATUS_PENDING,
    });
    await database()
      .db.insert(notifications)
      .values({
        id: `${fixture.prefix}-n-historical`,
        userId: fixture.authorId,
        projectId: fixture.projectId,
        eventType: EVENT_MR_CREATED,
        resourceType: "merge_request",
        resourceId: mrId,
        occurredAt: atSeconds(5),
        read: false,
        permanent: true,
      });

    // 固定时钟：避免真实时间抖动与同一毫秒排序依赖（07 §10）。
    const baseNow = new Date("2026-12-15T00:00:00.000Z");
    const removalNow = new Date(baseNow.getTime() - 60_000);
    const acceptNow = new Date(baseNow.getTime() + 60_000);
    const readNow = new Date(baseNow.getTime() + 120_000);
    await removeMember(
      fixture.ownerId,
      {
        projectId: fixture.projectId,
        targetUserId: fixture.authorId,
        opId: `${fixture.prefix}-op-remove`,
      },
      { db: database().db, now: removalNow },
    );
    const removedRows = await database()
      .db.select({ removedAt: projectMembers.removedAt })
      .from(projectMembers)
      .where(
        and(
          eq(projectMembers.projectId, fixture.projectId),
          eq(projectMembers.userId, fixture.authorId),
        ),
      );
    const removedAt = removedRows[0]?.removedAt;
    expect(removedAt).toBeInstanceOf(Date);

    const afterRemoval = await listNotifications(
      fixture.authorId,
      {},
      { executor: database().db, now: readNow },
    );
    expect(afterRemoval.total).toBe(1);
    expect(afterRemoval.unread_count).toBe(1);
    expect(afterRemoval.items[0]?.event_type).toBe(EVENT_MEMBER_REMOVED);
    expect(afterRemoval.items[0]?.project_id).toBeNull();

    const created = await createInvitation(
      fixture.ownerId,
      {
        projectId: fixture.projectId,
        role: "AUTHOR",
        identityType: "email",
        normalizedValue: `${fixture.authorId}@example.test`,
        expiresInHours: 24,
        opId: `${fixture.prefix}-op-invite`,
      },
      { db: database().db, now: removalNow },
    );
    expect(created.token).not.toBeNull();
    const accepted = await acceptInvitation(
      fixture.authorId,
      { token: created.token ?? "", opId: `${fixture.prefix}-op-accept` },
      { db: database().db, now: acceptNow },
    );
    expect(accepted.roleAdded).toBe(true);

    const branchRow = await database()
      .db.select({ abandonedMark: branches.abandonedMark })
      .from(branches)
      .where(eq(branches.id, branchId));
    expect(branchRow[0]?.abandonedMark).toBe(false);

    const rows = await listAllNotificationsForUser(database().db, fixture.authorId);
    const records: NotificationRecord[] = rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      projectId: row.projectId,
      eventType: row.eventType,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      occurredAt: row.occurredAt.toISOString(),
      read: row.read,
      permanent: row.permanent,
    }));
    const timeline = {
      userId: fixture.authorId,
      active: true,
      removedAt: removedAt?.toISOString() ?? null,
    };
    const historical = records.find((item) => item.id === `${fixture.prefix}-n-historical`);
    expect(historical).toBeDefined();
    if (historical !== undefined) {
      expect(isNotificationVisible(historical, timeline)).toBe(false);
    }
    const visible = filterVisibleNotifications(records, timeline);
    // 已兑换的 invitation_sent 由事件级失效（invitation_settled）隐藏，见下方读取侧断言。
    // 两条通知可能落在同一毫秒，断言集合而不依赖同刻排序（07 §10 确定性）。
    expect(visible.map((item) => item.eventType).sort()).toEqual(
      [EVENT_MEMBER_REMOVED, EVENT_INVITATION_SENT].sort(),
    );
    const afterRejoin = await listNotifications(
      fixture.authorId,
      {},
      { executor: database().db, now: readNow },
    );
    expect(afterRejoin.total).toBe(1);
    expect(afterRejoin.items.map((item) => item.event_type)).toEqual([EVENT_MEMBER_REMOVED]);
    expect(afterRejoin.unread_count).toBe(1);
  });
});
