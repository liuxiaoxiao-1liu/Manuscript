/**
 * 通知列表的分页与翻页令牌（02 §10、03 §5、03 §7）。
 *
 * 断言重点：翻页并集 = 可见集合、每页 `total` 与 `unread_count` 一致、
 * 游标篡改 / snapshot_token 过期 / 页大小越界分别返对应业务码。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { ERROR_CODES, HttpBoundaryError, errorHttpStatus } from "@server/http";
import type { NotificationListResult } from "@server/services";
import { listNotifications } from "@server/services";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  EXPECTED_AUTHOR_VISIBLE,
  NOTIFICATION_NOW,
  seedNotificationSet,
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

interface Rejection {
  readonly code: string;
  readonly status: number;
}

async function rejection(run: () => Promise<unknown>): Promise<Rejection> {
  try {
    await run();
  } catch (error) {
    if (error instanceof HttpBoundaryError) {
      return { code: error.code, status: errorHttpStatus(error.code) };
    }
    throw error;
  }
  throw new Error("期望抛出 HttpBoundaryError，但调用成功返回");
}

suite("通知列表：分页与 snapshot_token", () => {
  const prefix = createServicePrefix("notify-page");
  let handle: DatabaseHandle | undefined;
  let scenario: ScenarioIds;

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
  }, 60_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupServicePrefix(handle.db, prefix);
      await handle.pool.end();
    }
  }, 60_000);

  async function collectPages(): Promise<NotificationListResult[]> {
    const pages: NotificationListResult[] = [];
    let cursor: string | undefined;
    let snapshotToken: string | undefined;
    for (let round = 0; round < 10; round += 1) {
      const query: { cursor?: string; snapshot_token?: string; page_size?: string } = {
        page_size: "2",
      };
      if (cursor !== undefined) {
        query.cursor = cursor;
      }
      if (snapshotToken !== undefined) {
        query.snapshot_token = snapshotToken;
      }
      const page = await listNotifications(scenario.authorId, query, deps());
      pages.push(page);
      if (page.next_cursor === null) {
        return pages;
      }
      cursor = page.next_cursor;
      snapshotToken = page.snapshot_token;
    }
    throw new Error("翻页没有收敛，检查游标推进逻辑");
  }

  it("翻页并集等于可见集合，total 与 unread_count 每页一致", async () => {
    const pages = await collectPages();

    expect(pages.map((page) => page.items.length)).toEqual([2, 2, 2]);
    expect(pages.map((page) => page.total)).toEqual([6, 6, 6]);
    expect(pages.map((page) => page.unread_count)).toEqual([5, 5, 5]);
    expect(new Set(pages.map((page) => page.snapshot_token)).size).toBe(1);
    expect(pages.at(-1)?.next_cursor).toBeNull();
    expect(pages.flatMap((page) => page.items.map((item) => item.notification_id))).toEqual(
      expected,
    );
  });

  it("游标篡改与 snapshot_token 过期都返 invalid_cursor", async () => {
    const first = await listNotifications(scenario.authorId, { page_size: "1" }, deps());
    const cursor = first.next_cursor as string;

    const tampered = `${cursor.slice(0, -1)}${cursor.endsWith("A") ? "B" : "A"}`;
    const tamperedResult = await rejection(() =>
      listNotifications(
        scenario.authorId,
        { cursor: tampered, snapshot_token: first.snapshot_token, page_size: "1" },
        deps(),
      ),
    );
    expect(tamperedResult).toEqual({ code: ERROR_CODES.invalid_cursor, status: 400 });

    const expiredResult = await rejection(() =>
      listNotifications(
        scenario.authorId,
        { cursor, snapshot_token: first.snapshot_token, page_size: "1" },
        { executor: database().db, now: new Date(NOTIFICATION_NOW.getTime() + 16 * 60 * 1000) },
      ),
    );
    expect(expiredResult).toEqual({ code: ERROR_CODES.invalid_cursor, status: 400 });
  });

  it("页大小越界返 page_size_exceeded", async () => {
    const result = await rejection(() =>
      listNotifications(scenario.authorId, { page_size: "101" }, deps()),
    );
    expect(result).toEqual({ code: ERROR_CODES.page_size_exceeded, status: 400 });
  });
});
