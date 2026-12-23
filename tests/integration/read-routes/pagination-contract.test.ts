/**
 * 只读路由：列表分页、snapshot_token 契约与查询/路径参数错误码（02 §10、03 §5、01 §8）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { projectMembers, projects } from "@db/schema";
import { ERROR_CODES } from "@server/http";
import { AUTHOR_ROLE } from "@server/repositories";
import { closeServiceDatabase } from "@server/services";

import { GET as getMyProjects } from "../../../app/api/my-projects/route";
import { GET as getNotifications } from "../../../app/api/notifications/route";
import { GET as getMrList } from "../../../app/api/projects/[slug]/merge-requests/route";
import { GET as getMrDetail } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/route";
import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  atSeconds,
  createServicePrefix,
  seedScenario,
  type ScenarioIds,
} from "../services/support/read-fixtures";
import {
  cleanupReadPrefix,
  expectCommonHeaders,
  expectRouteError,
  getRequest,
  installReadRouteRuntime,
  issueCookie,
  readJsonRecord,
  seedRouteNotifications,
} from "./support";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

interface ListPage {
  readonly items: Array<Record<string, unknown>>;
  readonly total: number;
  readonly next_cursor: string | null;
  readonly snapshot_token: string;
  readonly unread_count?: number;
}

interface PageRequest {
  readonly path: string;
  readonly cookie: string | undefined;
  readonly slug?: string;
  readonly pageSize: string;
  readonly cursor?: string | null;
  readonly snapshotToken?: string | null;
}

suite("只读路由：分页与 snapshot_token 契约", () => {
  const prefix = createServicePrefix("route-page");
  let handle: DatabaseHandle | undefined;
  let scenario: ScenarioIds;
  let authorCookie: string;
  let reviewerCookie: string;
  let counter = 0;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  function nextRid(label: string): string {
    counter += 1;
    return `rid-${label}-${counter}`;
  }

  function buildListPath(request: PageRequest): string {
    const search = new URLSearchParams({ page_size: request.pageSize });
    if (typeof request.cursor === "string") {
      search.set("cursor", request.cursor);
    }
    if (typeof request.snapshotToken === "string") {
      search.set("snapshot_token", request.snapshotToken);
    }
    return `${request.path}?${search.toString()}`;
  }

  async function fetchListPage(request: PageRequest, rid: string): Promise<ListPage> {
    const path = buildListPath(request);
    let response: Response;
    if (request.path.endsWith("/merge-requests") && request.slug !== undefined) {
      response = await getMrList(getRequest(path, rid, request.cookie), {
        params: Promise.resolve({ slug: request.slug }),
      });
    } else if (request.path === "/api/notifications") {
      response = await getNotifications(getRequest(path, rid, request.cookie));
    } else {
      response = await getMyProjects(getRequest(path, rid, request.cookie));
    }
    expect(response.status).toBe(200);
    expectCommonHeaders(response, rid);
    return (await readJsonRecord(response)) as unknown as ListPage;
  }

  async function collectPages(request: Omit<PageRequest, "cursor" | "snapshotToken">) {
    const pages: ListPage[] = [];
    let cursor: string | null = null;
    let snapshotToken: string | null = null;
    for (let round = 0; round < 10; round += 1) {
      const page = await fetchListPage({ ...request, cursor, snapshotToken }, nextRid("page"));
      pages.push(page);
      if (page.next_cursor === null) {
        return pages;
      }
      cursor = page.next_cursor;
      snapshotToken = page.snapshot_token;
    }
    throw new Error("翻页没有收敛，检查游标推进逻辑");
  }

  function mrPath(slug: string): string {
    return `/api/projects/${encodeURIComponent(slug)}/merge-requests`;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    scenario = await seedScenario(database().db, prefix);
    await seedRouteNotifications(database().db, scenario, prefix);
    await database()
      .db.insert(projects)
      .values([
        {
          id: `${prefix}-extra-1`,
          slug: `${prefix}-extra-slug-1`,
          name: "额外项目 1",
          mainRevisionToken: `${prefix}-extra-token-1`,
          createdAt: atSeconds(10),
          updatedAt: atSeconds(10),
        },
        {
          id: `${prefix}-extra-2`,
          slug: `${prefix}-extra-slug-2`,
          name: "额外项目 2",
          mainRevisionToken: `${prefix}-extra-token-2`,
          createdAt: atSeconds(11),
          updatedAt: atSeconds(11),
        },
      ]);
    await database()
      .db.insert(projectMembers)
      .values([
        {
          projectId: `${prefix}-extra-1`,
          userId: scenario.authorId,
          role: AUTHOR_ROLE,
          joinedAt: atSeconds(11),
        },
        {
          projectId: `${prefix}-extra-2`,
          userId: scenario.authorId,
          role: AUTHOR_ROLE,
          joinedAt: atSeconds(12),
        },
      ]);
    const context = installReadRouteRuntime(database().db);
    authorCookie = await issueCookie(context, scenario.authorId);
    reviewerCookie = await issueCookie(context, scenario.reviewerId);
  }, 60_000);

  afterAll(async () => {
    setAuthRuntime(null);
    if (handle !== undefined) {
      await cleanupReadPrefix(handle.db, prefix);
      await handle.pool.end();
    }
    await closeServiceDatabase();
  }, 60_000);

  it("MR 列表夹心翻页：并集等于可见集合，total 与 snapshot_token 每页一致", async () => {
    const pages = await collectPages({
      path: mrPath(scenario.slug),
      slug: scenario.slug,
      cookie: authorCookie,
      pageSize: "2",
    });

    expect(pages.map((page) => page.items.length)).toEqual([2, 2, 1]);
    expect(pages.map((page) => page.total)).toEqual([5, 5, 5]);
    expect(new Set(pages.map((page) => page.snapshot_token)).size).toBe(1);
    expect(pages.at(-1)?.next_cursor).toBeNull();

    const union = pages.flatMap((page) => page.items.map((item) => item["mr_id"]));
    expect(union).toEqual([
      scenario.mrClosed,
      scenario.mrApproved,
      scenario.mrInReview,
      scenario.mrPending,
      scenario.mrMerged,
    ]);
    expect(union).not.toContain(scenario.mrOtherAuthor);
  });

  it("MR 列表 snapshot_token：绑定身份与 scope，缺带/篡改/跨身份/跨列表都返 invalid_cursor", async () => {
    const first = await fetchListPage(
      {
        path: mrPath(scenario.slug),
        slug: scenario.slug,
        cookie: authorCookie,
        pageSize: "1",
      },
      nextRid("mr-first"),
    );
    const cursor = first.next_cursor as string;
    expect(cursor).not.toBeNull();

    const continued = await fetchListPage(
      {
        path: mrPath(scenario.slug),
        slug: scenario.slug,
        cookie: authorCookie,
        pageSize: "1",
        cursor,
        snapshotToken: first.snapshot_token,
      },
      nextRid("mr-continue"),
    );
    expect(continued.snapshot_token).toBe(first.snapshot_token);
    expect(continued.total).toBe(5);

    const missingSnapshot = await getMrList(
      getRequest(
        `${mrPath(scenario.slug)}?page_size=1&cursor=${encodeURIComponent(cursor)}`,
        "rid-mr-missing-snapshot",
        authorCookie,
      ),
      { params: Promise.resolve({ slug: scenario.slug }) },
    );
    await expectRouteError(
      missingSnapshot,
      400,
      ERROR_CODES.invalid_cursor,
      "rid-mr-missing-snapshot",
    );

    const tampered = `${cursor.slice(0, -1)}${cursor.endsWith("A") ? "B" : "A"}`;
    const tamperedResponse = await getMrList(
      getRequest(
        `${mrPath(scenario.slug)}?page_size=1&cursor=${encodeURIComponent(tampered)}&snapshot_token=${encodeURIComponent(first.snapshot_token)}`,
        "rid-mr-tampered",
        authorCookie,
      ),
      { params: Promise.resolve({ slug: scenario.slug }) },
    );
    await expectRouteError(tamperedResponse, 400, ERROR_CODES.invalid_cursor, "rid-mr-tampered");

    const crossUser = await getMrList(
      getRequest(
        `${mrPath(scenario.slug)}?page_size=1&cursor=${encodeURIComponent(cursor)}&snapshot_token=${encodeURIComponent(first.snapshot_token)}`,
        "rid-mr-cross-user",
        reviewerCookie,
      ),
      { params: Promise.resolve({ slug: scenario.slug }) },
    );
    await expectRouteError(crossUser, 400, ERROR_CODES.invalid_cursor, "rid-mr-cross-user");

    const notifications = await fetchListPage(
      { path: "/api/notifications", cookie: authorCookie, pageSize: "1" },
      nextRid("notify-for-scope"),
    );
    const crossScope = await getMrList(
      getRequest(
        `${mrPath(scenario.slug)}?page_size=1&cursor=${encodeURIComponent(cursor)}&snapshot_token=${encodeURIComponent(notifications.snapshot_token)}`,
        "rid-mr-cross-scope",
        authorCookie,
      ),
      { params: Promise.resolve({ slug: scenario.slug }) },
    );
    await expectRouteError(crossScope, 400, ERROR_CODES.invalid_cursor, "rid-mr-cross-scope");
  });

  it("MR 列表与详情：页大小越界、非法页大小、未知/重复查询与非法路径 ID 各有对应业务码", async () => {
    const cases: Array<{ readonly path: string; readonly code: string; readonly label: string }> = [
      {
        path: `${mrPath(scenario.slug)}?page_size=101`,
        code: ERROR_CODES.page_size_exceeded,
        label: "page-size-exceeded",
      },
      {
        path: `${mrPath(scenario.slug)}?page_size=0`,
        code: ERROR_CODES.invalid_request,
        label: "page-size-zero",
      },
      {
        path: `${mrPath(scenario.slug)}?page_size=1.5`,
        code: ERROR_CODES.invalid_request,
        label: "page-size-float",
      },
      {
        path: `${mrPath(scenario.slug)}?page_size=abc`,
        code: ERROR_CODES.invalid_request,
        label: "page-size-text",
      },
      {
        path: `${mrPath(scenario.slug)}?offset=1`,
        code: ERROR_CODES.invalid_request,
        label: "unknown-query",
      },
      {
        path: `${mrPath(scenario.slug)}?page_size=1&page_size=2`,
        code: ERROR_CODES.invalid_request,
        label: "duplicate-query",
      },
    ];
    for (const item of cases) {
      const rid = `rid-${item.label}`;
      const response = await getMrList(getRequest(item.path, rid, authorCookie), {
        params: Promise.resolve({ slug: scenario.slug }),
      });
      await expectRouteError(response, 400, item.code, rid);
    }

    const invisible = await getMrList(
      getRequest(`${mrPath(scenario.slug)}?page_size=101`, "rid-invisible-bad-page", undefined),
      { params: Promise.resolve({ slug: scenario.slug }) },
    );
    await expectRouteError(invisible, 404, ERROR_CODES.not_found, "rid-invisible-bad-page");

    const badMrId = await getMrDetail(
      getRequest(`${mrPath(scenario.slug)}/${"x".repeat(129)}`, "rid-bad-mr-id", authorCookie),
      { params: Promise.resolve({ slug: scenario.slug, mrId: "x".repeat(129) }) },
    );
    await expectRouteError(badMrId, 400, ERROR_CODES.invalid_request, "rid-bad-mr-id");
  });

  it("通知列表翻页：并集等于可见集合，total 与 unread_count 每页一致", async () => {
    const pages = await collectPages({
      path: "/api/notifications",
      cookie: authorCookie,
      pageSize: "2",
    });

    expect(pages.map((page) => page.items.length)).toEqual([2, 1]);
    expect(pages.map((page) => page.total)).toEqual([3, 3]);
    expect(pages.map((page) => page.unread_count)).toEqual([2, 2]);
    expect(new Set(pages.map((page) => page.snapshot_token)).size).toBe(1);
    expect(pages.at(-1)?.next_cursor).toBeNull();
    expect(pages.flatMap((page) => page.items.map((item) => item["notification_id"]))).toEqual([
      `${prefix}-rn-author-1`,
      `${prefix}-rn-author-2`,
      `${prefix}-rn-author-3`,
    ]);
  });

  it("通知列表：页大小越界返 page_size_exceeded，带游标缺 snapshot_token 返 invalid_cursor", async () => {
    const page = await fetchListPage(
      { path: "/api/notifications", cookie: authorCookie, pageSize: "1" },
      nextRid("notify-first"),
    );
    const cursor = page.next_cursor as string;

    const missingSnapshot = await getNotifications(
      getRequest(
        `/api/notifications?page_size=1&cursor=${encodeURIComponent(cursor)}`,
        "rid-notify-missing-snapshot",
        authorCookie,
      ),
    );
    await expectRouteError(
      missingSnapshot,
      400,
      ERROR_CODES.invalid_cursor,
      "rid-notify-missing-snapshot",
    );

    const exceeded = await getNotifications(
      getRequest("/api/notifications?page_size=101", "rid-notify-exceeded", authorCookie),
    );
    await expectRouteError(exceeded, 400, ERROR_CODES.page_size_exceeded, "rid-notify-exceeded");
  });

  it("我的项目分页：逐页并集覆盖全部可见项目，total 与 snapshot_token 一致", async () => {
    const pages = await collectPages({
      path: "/api/my-projects",
      cookie: authorCookie,
      pageSize: "1",
    });

    expect(pages.map((page) => page.items.length)).toEqual([1, 1, 1]);
    expect(pages.map((page) => page.total)).toEqual([3, 3, 3]);
    expect(new Set(pages.map((page) => page.snapshot_token)).size).toBe(1);
    expect(pages.at(-1)?.next_cursor).toBeNull();
    const union = pages.flatMap((page) => page.items.map((item) => item["project_id"]));
    expect(union).toHaveLength(3);
    expect(new Set(union)).toEqual(
      new Set([scenario.projectId, `${prefix}-extra-1`, `${prefix}-extra-2`]),
    );
  });

  it("我的项目：页大小越界、未知查询与游标缺 snapshot_token 各自返对应业务码", async () => {
    const first = await fetchListPage(
      { path: "/api/my-projects", cookie: authorCookie, pageSize: "1" },
      nextRid("my-first"),
    );
    const cursor = first.next_cursor as string;

    const cases: Array<{ readonly query: string; readonly code: string; readonly label: string }> =
      [
        { query: "page_size=101", code: ERROR_CODES.page_size_exceeded, label: "my-exceeded" },
        { query: "page_size=0", code: ERROR_CODES.invalid_request, label: "my-zero" },
        { query: "offset=1", code: ERROR_CODES.invalid_request, label: "my-unknown" },
        {
          query: `page_size=1&cursor=${encodeURIComponent(cursor)}`,
          code: ERROR_CODES.invalid_cursor,
          label: "my-missing-snapshot",
        },
        {
          query: `page_size=1&cursor=${encodeURIComponent(cursor)}&snapshot_token=${encodeURIComponent(first.snapshot_token)}`,
          code: ERROR_CODES.invalid_cursor,
          label: "my-cross-user",
        },
      ];
    for (const item of cases) {
      const rid = `rid-${item.label}`;
      const cookie = item.label === "my-cross-user" ? reviewerCookie : authorCookie;
      const response = await getMyProjects(
        getRequest(`/api/my-projects?${item.query}`, rid, cookie),
      );
      await expectRouteError(response, 400, item.code, rid);
    }
  });
});
