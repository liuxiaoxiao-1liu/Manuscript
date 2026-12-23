/**
 * 通知的失效重算与可见性（02 §6、01 §5.1 / §5.2、02 §10）。
 *
 * 断言重点：按当前事实重算事件级失效、成员关系解除后整条项目类通知消失、
 * 账号级通知保留且不恢复、条目只含白名单键（02 §6 载荷禁含）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { FORBIDDEN_PAYLOAD_KEYS } from "@server/domain";
import { listNotifications } from "@server/services";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  EXPECTED_AUTHOR_VISIBLE,
  INVITATION_RESOURCE,
  MERGE_REQUEST_RESOURCE,
  NOTIFICATION_NOW,
  seedNotificationSet,
  seedRejoinedMember,
} from "./support/notification-seed";
import {
  cleanupServicePrefix,
  createServicePrefix,
  seedScenario,
  type ScenarioIds,
} from "./support/read-fixtures";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

function collectKeys(value: unknown, path: string, out: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectKeys(item, `${path}[${index}]`, out));
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out.push(path === "" ? key : `${path}.${key}`);
      collectKeys(child, path === "" ? key : `${path}.${key}`, out);
    }
  }
}

suite("通知列表：失效重算与可见性", () => {
  const prefix = createServicePrefix("notify-vis");
  const rejoinPrefix = createServicePrefix("notify-rejoin");
  let handle: DatabaseHandle | undefined;
  let scenario: ScenarioIds;
  let rejoinScenario: ScenarioIds;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  const deps = () => ({ executor: database().db, now: NOTIFICATION_NOW });
  const expected = EXPECTED_AUTHOR_VISIBLE.map((suffix) => `${prefix}-${suffix}`);

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    scenario = await seedScenario(database().db, prefix);
    await seedNotificationSet(database().db, scenario, prefix);
    rejoinScenario = await seedScenario(database().db, rejoinPrefix);
    await seedRejoinedMember(database().db, rejoinScenario, rejoinPrefix);
  }, 60_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupServicePrefix(handle.db, prefix);
      await cleanupServicePrefix(handle.db, rejoinPrefix);
      await handle.pool.end();
    }
  }, 60_000);

  it("按当前事实重算失效：终态 MR、他人的指派、已作废通过、过期邀请都隐藏", async () => {
    const page = await listNotifications(scenario.authorId, { page_size: "100" }, deps());

    expect(page.total).toBe(6);
    expect(page.items.map((item) => item.notification_id)).toEqual(expected);
    expect(page.unread_count).toBe(5);
  });

  it("MR 经 T12/T13 进入 closed 后 approved 通知仍有效，T9/T16 类终态之外不再误失效", async () => {
    const page = await listNotifications(scenario.authorId, { page_size: "100" }, deps());
    const ids = page.items.map((item) => item.notification_id);

    expect(ids).toContain(`${prefix}-n-approved-closed`);
    expect(ids).not.toContain(`${prefix}-n-approved-voided`);
  });

  it("通知条目只含白名单键，递归扫描不到禁用载荷字段（02 §6）", async () => {
    const page = await listNotifications(scenario.authorId, {}, deps());
    const merged = page.items.find(
      (item) => item.notification_id === `${prefix}-n-merged-permanent`,
    );
    const invitation = page.items.find(
      (item) => item.notification_id === `${prefix}-n-invitation-valid`,
    );

    expect(merged).toEqual({
      notification_id: `${prefix}-n-merged-permanent`,
      event_type: "merged",
      resource_type: MERGE_REQUEST_RESOURCE,
      resource_id: scenario.mrMerged,
      project_id: scenario.projectId,
      project_slug: scenario.slug,
      occurred_at: "2026-01-01T00:01:42.000Z",
      read: true,
      permanent: true,
    });
    expect(invitation?.resource_type).toBe(INVITATION_RESOURCE);
    expect(invitation?.permanent).toBe(false);

    const keys: string[] = [];
    collectKeys(page.items, "", keys);
    const leaked = FORBIDDEN_PAYLOAD_KEYS.filter((key) =>
      keys.some((path) => (path.split(".").pop() ?? path) === key),
    );
    expect(leaked).toEqual([]);
    expect(Object.keys(merged ?? {}).sort()).toEqual([
      "event_type",
      "notification_id",
      "occurred_at",
      "permanent",
      "project_id",
      "project_slug",
      "read",
      "resource_id",
      "resource_type",
    ]);
  });

  it("项目类通知的 project_slug 与项目 slug 一致（01 §7）", async () => {
    const page = await listNotifications(scenario.authorId, { page_size: "100" }, deps());
    const projectItems = page.items.filter((item) => item.project_id !== null);

    expect(projectItems.length).toBeGreaterThan(0);
    for (const item of projectItems) {
      expect(item.project_slug).toBe(scenario.slug);
    }
  });

  it("账号级通知的 project_slug 为 null（01 §7）", async () => {
    const page = await listNotifications(scenario.removedId, {}, deps());

    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.project_id).toBeNull();
    expect(page.items[0]?.project_slug).toBeNull();
  });

  it("已移除成员的项目类通知整体隐藏，账号级移除通知保留（01 §5.2）", async () => {
    const page = await listNotifications(scenario.removedId, {}, deps());

    expect(page.total).toBe(1);
    expect(page.items.map((item) => item.notification_id)).toEqual([`${prefix}-n-account-removed`]);
    expect(page.items[0]?.project_id).toBeNull();
    expect(page.items[0]?.project_slug).toBeNull();
    expect(page.unread_count).toBe(1);
  });

  it("移除后重新加入：历史项目类通知仍隐藏，unread_count 只剩账号级 1 条", async () => {
    const page = await listNotifications(rejoinScenario.removedId, {}, deps());

    expect(page.total).toBe(1);
    expect(page.items.map((item) => item.notification_id)).toEqual([
      `${rejoinPrefix}-n-rejoin-account`,
    ]);
    expect(page.items[0]?.project_id).toBeNull();
    expect(page.unread_count).toBe(1);
  });

  it("被指派审稿人只看到仍然属于自己指派的通知", async () => {
    const reviewerPage = await listNotifications(scenario.reviewerId, {}, deps());
    expect(reviewerPage.total).toBe(1);
    expect(reviewerPage.items[0]?.notification_id).toBe(`${prefix}-n-assigned-to-reviewer`);

    const authorPage = await listNotifications(scenario.authorId, {}, deps());
    expect(authorPage.items.map((item) => item.notification_id)).not.toContain(
      `${prefix}-n-assigned-to-other`,
    );
  });

  it("协作关系解除后新增通知失效，仍在协作中的新增通知保留", async () => {
    const page = await listNotifications(scenario.collaboratorId, {}, deps());

    expect(page.total).toBe(1);
    expect(page.items[0]?.notification_id).toBe(`${prefix}-n-collaboration-active`);
  });

  it("未登录返 401 unauthenticated（02 §11 入口层）", async () => {
    let code: string | undefined;
    try {
      await listNotifications(null, {}, deps());
    } catch (error) {
      code = (error as { code?: string }).code;
    }
    expect(code).toBe("unauthenticated");
  });
});
