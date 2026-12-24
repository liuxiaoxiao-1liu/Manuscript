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
