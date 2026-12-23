/**
 * MR 列表的可见集合下推与分页（02 §10、02 §13、03 §5）。
 *
 * 关键断言：夹心数据下「翻页并集 = 可见集合」「每页 total 相同且等于可见集合基数」，
 * 这是「先过滤再分页」唯一可证伪的验证方式（AGENTS.md §3.3 列表/分页必测项）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import type { MergeRequestListResult } from "@server/services";
import { ERROR_CODES, HttpBoundaryError, errorHttpStatus } from "@server/http";
import { createCursorCodec } from "@server/http";
import { listMergeRequests } from "@server/services";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  BASE_TIME,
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

const CURSOR_SECRET = process.env.CURSOR_SECRET;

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

suite("MR 列表：可见集合下推 + 游标分页", () => {
  const prefix = createServicePrefix("mrlist");
  let handle: DatabaseHandle | undefined;
  let scenario: ScenarioIds;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  const deps = () => ({ executor: database().db });

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    scenario = await seedScenario(database().db, prefix);
  }, 60_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupServicePrefix(handle.db, prefix);
      await handle.pool.end();
    }
  }, 60_000);

  async function collectAllPages(
    actorId: string | null,
    pageSize: string,
  ): Promise<MergeRequestListResult[]> {
    const pages: MergeRequestListResult[] = [];
    let cursor: string | undefined;
    let snapshotToken: string | undefined;
    for (let round = 0; round < 10; round += 1) {
      const query: { cursor?: string; snapshot_token?: string; page_size?: string } = {
        page_size: pageSize,
      };
      if (cursor !== undefined) {
        query.cursor = cursor;
      }
      if (snapshotToken !== undefined) {
        query.snapshot_token = snapshotToken;
      }
      const page = await listMergeRequests(actorId, scenario.projectId, query, deps());
      pages.push(page);
      if (page.next_cursor === null) {
        return pages;
      }
      cursor = page.next_cursor;
      snapshotToken = page.snapshot_token;
    }
    throw new Error("翻页没有收敛，检查游标推进逻辑");
  }

  it("total 等于各身份的可见集合基数", async () => {
    const totals = new Map<string, number>();
    for (const [label, actorId] of [
      ["owner", scenario.ownerId],
      ["author", scenario.authorId],
      ["reviewer", scenario.reviewerId],
      ["collaborator", scenario.collaboratorId],
      ["otherAuthor", scenario.otherAuthorId],
    ] as const) {
      const page = await listMergeRequests(
        actorId,
        scenario.projectId,
        { page_size: "100" },
        deps(),
      );
      totals.set(label, page.total);
      expect(page.items.length).toBe(page.total);
    }
    expect([...totals.entries()]).toEqual([
      ["owner", 6],
      ["author", 5],
      ["reviewer", 3],
      ["collaborator", 1],
      ["otherAuthor", 1],
    ]);
  });

  it("夹心数据下翻页并集等于可见集合，且每页 total 与 snapshot_token 一致", async () => {
    const pages = await collectAllPages(scenario.authorId, "2");

    expect(pages.map((page) => page.items.length)).toEqual([2, 2, 1]);
    expect(pages.map((page) => page.total)).toEqual([5, 5, 5]);
    expect(new Set(pages.map((page) => page.snapshot_token)).size).toBe(1);
    expect(pages.at(-1)?.next_cursor).toBeNull();

    const union = pages.flatMap((page) => page.items.map((item) => item.mr_id));
    expect(union).toEqual([
      scenario.mrClosed,
      scenario.mrApproved,
      scenario.mrInReview,
      scenario.mrPending,
      scenario.mrMerged,
    ]);
    // 不可见的他人 MR 从未出现在任何一页。
    expect(union).not.toContain(scenario.mrOtherAuthor);
  });

  it("审稿人只看被指派的 MR，逐页并集与可见集合一致", async () => {
    const pages = await collectAllPages(scenario.reviewerId, "1");

    expect(pages.map((page) => page.total)).toEqual([3, 3, 3]);
    expect(pages.flatMap((page) => page.items.map((item) => item.mr_id))).toEqual([
      scenario.mrApproved,
      scenario.mrInReview,
      scenario.mrMerged,
    ]);
    expect(pages.flatMap((page) => page.items.map((item) => item.viewer_relation))).toEqual([
      "assignee",
      "assignee",
      "assignee",
    ]);
  });

  it("协作者只看到自己参与的 MR，关系为 collaborator", async () => {
    const page = await listMergeRequests(scenario.collaboratorId, scenario.projectId, {}, deps());
    expect(page.total).toBe(1);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.mr_id).toBe(scenario.mrInReview);
    expect(page.items[0]?.viewer_relation).toBe("collaborator");
  });

  it("作者身份在列表里呈现为 author，主编呈现为 owner", async () => {
    const authorPage = await listMergeRequests(
      scenario.authorId,
      scenario.projectId,
      { page_size: "100" },
      deps(),
    );
    expect(authorPage.items.map((item) => item.viewer_relation)).toEqual([
      "author",
      "author",
      "author",
      "author",
      "author",
    ]);

    const ownerPage = await listMergeRequests(
      scenario.ownerId,
      scenario.projectId,
      { page_size: "100" },
      deps(),
    );
    expect(ownerPage.items.map((item) => item.viewer_relation)).toEqual([
      "owner",
      "owner",
      "owner",
      "owner",
      "owner",
      "owner",
    ]);
  });

  it("非成员 / 已移除成员 / 未登录返 404，而不是空列表", async () => {
    for (const actorId of [scenario.outsiderId, scenario.removedId, null]) {
      const result = await rejection(() =>
        listMergeRequests(actorId, scenario.projectId, {}, deps()),
      );
      expect(result).toEqual({ code: ERROR_CODES.not_found, status: 404 });
    }
  });

  it("页大小越界与非法值分别返 page_size_exceeded / invalid_request", async () => {
    const exceeded = await rejection(() =>
      listMergeRequests(scenario.ownerId, scenario.projectId, { page_size: "101" }, deps()),
    );
    expect(exceeded).toEqual({ code: ERROR_CODES.page_size_exceeded, status: 400 });

    for (const pageSize of ["0", "1.5", "abc"]) {
      const invalid = await rejection(() =>
        listMergeRequests(scenario.ownerId, scenario.projectId, { page_size: pageSize }, deps()),
      );
      expect(invalid).toEqual({ code: ERROR_CODES.invalid_request, status: 400 });
    }
  });

  it("游标篡改、缺 snapshot_token、跨身份与过期都返 invalid_cursor", async () => {
    const first = await listMergeRequests(
      scenario.authorId,
      scenario.projectId,
      { page_size: "1" },
      deps(),
    );
    const cursor = first.next_cursor;
    expect(cursor).not.toBeNull();
    const snapshotToken = first.snapshot_token;

    const tampered = `${(cursor as string).slice(0, -1)}${(cursor as string).endsWith("A") ? "B" : "A"}`;
    const tamperedResult = await rejection(() =>
      listMergeRequests(
        scenario.authorId,
        scenario.projectId,
        { cursor: tampered, snapshot_token: snapshotToken, page_size: "1" },
        deps(),
      ),
    );
    expect(tamperedResult).toEqual({ code: ERROR_CODES.invalid_cursor, status: 400 });

    const missingSnapshot = await rejection(() =>
      listMergeRequests(
        scenario.authorId,
        scenario.projectId,
        { cursor: cursor as string, page_size: "1" },
        deps(),
      ),
    );
    expect(missingSnapshot).toEqual({ code: ERROR_CODES.invalid_cursor, status: 400 });

    const crossUser = await rejection(() =>
      listMergeRequests(
        scenario.reviewerId,
        scenario.projectId,
        { cursor: cursor as string, snapshot_token: snapshotToken, page_size: "1" },
        deps(),
      ),
    );
    expect(crossUser).toEqual({ code: ERROR_CODES.invalid_cursor, status: 400 });

    const expired = await rejection(() =>
      listMergeRequests(
        scenario.authorId,
        scenario.projectId,
        { cursor: cursor as string, snapshot_token: snapshotToken, page_size: "1" },
        {
          executor: database().db,
          now: new Date(BASE_TIME.getTime() + 16 * 60 * 1000),
        },
      ),
    );
    expect(expired).toEqual({ code: ERROR_CODES.invalid_cursor, status: 400 });
  });

  it("游标是服务端签发的 (sort_key, id)，客户端可直接解码出排序列但仍被签名保护", async () => {
    const first = await listMergeRequests(
      scenario.authorId,
      scenario.projectId,
      { page_size: "1" },
      deps(),
    );
    const payload = createCursorCodec(CURSOR_SECRET as string).decode(first.next_cursor as string);
    expect(payload.id).toBe(scenario.mrClosed);
    expect(typeof payload.sortKey).toBe("string");
    expect(payload.sortKey).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
    expect(payload.sortKey).toBe("2026-01-01T00:00:05.000000Z");
  });
});
