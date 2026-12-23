/**
 * 分支列表、项目设置、轮次对比的集成测试（05 §3.7 B1–B5；02 §3.1/§10/§11.1）。
 * 真实库、唯一前缀造数并清理；断言状态码、响应键集、可见性与投影。
 */
import { randomUUID } from "node:crypto";

import { eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { MrStatus, ProjectRole } from "@contracts/enums";
import type { DatabaseHandle } from "@db/client";
import {
  branchCommits,
  branches,
  mergeRequestCollaborators,
  mergeRequestRounds,
  mergeRequests,
  paragraphVersions,
  projectMembers,
  projects,
  sessions,
  users,
} from "@db/schema";
import { ERROR_CODES } from "@server/http";
import {
  AUTHOR_ROLE,
  BRANCH_COMMIT_SOURCE,
  IN_REVIEW_AWAITING_REVIEWER,
  OWNER_ROLE,
  PENDING_ASSIGNMENT,
  REVIEWER_ROLE,
  allocateParagraphIds,
  insertSnapshot,
} from "@server/repositories";
import type { Database } from "@server/repositories";
import { closeServiceDatabase } from "@server/services";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { GET as getBranchesRoute } from "../../../app/api/projects/[slug]/branches/route";
import { GET as getRoundsRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/rounds/route";
import {
  GET as getProjectRoute,
  PATCH as patchProjectRoute,
} from "../../../app/api/projects/[slug]/route";
import { activeEntry, acquireContentLock, snapshotOf, tombstoneEntry } from "../content/support";
import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  authFor,
  expectWriteError,
  installWriteRuntime,
  type AuthHeaders,
} from "../write-routes/support";
import {
  expectCommonHeaders,
  expectRouteError,
  getRequest,
  readJsonRecord,
  sortedKeys,
} from "./support";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const BASE_TIME = new Date("2026-01-01T00:00:00.000Z");
const atSeconds = (offset: number): Date => new Date(BASE_TIME.getTime() + offset * 1000);
const createPrefix = (label: string): string => `it-branch-list-${label}-${randomUUID()}`;
const IDS = ["owner", "author", "other", "reviewer", "collab"] as const;
const ALL = [...IDS, "outsider"] as const;
type Identity = (typeof ALL)[number];
const ITEM_KEYS = [
  "abandoned_mark",
  "branch_id",
  "created_at",
  "latest_mr",
  "name",
  "owner_display_name",
  "owner_id",
  "writable",
];
const ROUND_KEYS = ["created_at", "paragraphs", "round_number", "voided", "voided_at"];
const PARAGRAPH_KEYS = ["content", "paragraph_id", "position"];

async function seedScenario(db: Database, prefix: string, archived = false) {
  const projectId = `${prefix}-project`;
  const slug = `${prefix}-slug`;
  await db.insert(projects).values({
    id: projectId,
    slug,
    name: `${prefix} 项目`,
    intro: `${prefix} 简介`,
    mainRevisionToken: `${prefix}-main-token`,
    archivedAt: archived ? atSeconds(30) : null,
  });
  const userId = Object.fromEntries(
    ALL.map((label) => [label, `${prefix}-user-${label}`]),
  ) as Record<Identity, string>;
  await db.insert(users).values(
    Object.values(userId).map((id) => ({
      id,
      emailNormalized: `${id}@example.test`,
      passwordHash: "argon2id$test",
      displayName: `${prefix}-${id}`,
      emailVerifiedAt: BASE_TIME,
    })),
  );
  const member = (label: Identity, role: ProjectRole, at: number) => ({
    projectId,
    userId: userId[label],
    role,
    joinedAt: atSeconds(at),
  });
  await db
    .insert(projectMembers)
    .values([
      member("owner", OWNER_ROLE, 0),
      member("author", AUTHOR_ROLE, 1),
      member("other", AUTHOR_ROLE, 2),
      member("reviewer", REVIEWER_ROLE, 3),
      member("collab", AUTHOR_ROLE, 4),
    ]);

  const bOwner = `${prefix}-branch-owner`;
  const bAuthor = `${prefix}-branch-author`;
  const bOther = `${prefix}-branch-other`;
  await db.insert(branches).values([
    {
      id: bOwner,
      projectId,
      ownerId: userId.owner,
      name: "owner-branch",
      createdAt: atSeconds(10),
    },
    {
      id: bAuthor,
      projectId,
      ownerId: userId.author,
      name: "author-branch",
      createdAt: atSeconds(20),
    },
    {
      id: bOther,
      projectId,
      ownerId: userId.other,
      name: "other-branch",
      createdAt: atSeconds(30),
    },
  ]);

  const commitA1 = `${prefix}-commit-a1`;
  const commitA2 = `${prefix}-commit-a2`;
  await db.insert(branchCommits).values([
    { id: commitA1, branchId: bAuthor, seq: 1, contentHash: "hash-1" },
    { id: commitA2, branchId: bAuthor, seq: 2, contentHash: "hash-2" },
  ]);
  const ids = await db.transaction(async (tx) => {
    const [p0, p1, p2] = await allocateParagraphIds(tx, { projectId, count: 3 });
    if (p0 === undefined || p1 === undefined || p2 === undefined) {
      throw new Error("段落 ID 分配失败");
    }
    const snap = (sourceId: string, entries: Parameters<typeof snapshotOf>[0]) =>
      insertSnapshot(tx, {
        projectId,
        sourceType: BRANCH_COMMIT_SOURCE,
        sourceId,
        snapshot: snapshotOf(entries),
      });
    await snap(commitA1, [activeEntry(p0, 0, "第一段"), activeEntry(p1, 1, "第二段")]);
    await snap(commitA2, [
      activeEntry(p2, 2, "新段落"),
      activeEntry(p0, 0, "第一段改"),
      tombstoneEntry(p1, 1),
    ]);
    return { p0, p1, p2 };
  });

  const mrOwner = `${prefix}-mr-owner`;
  const mrAuthor = `${prefix}-mr-author`;
  const mrOther = `${prefix}-mr-other`;
  const mrNewer = `${prefix}-mr-newer`;
  const mrRow = (
    id: string,
    author: Identity,
    assignee: Identity | null,
    branchId: string,
    createdAt: number,
    status: MrStatus = IN_REVIEW_AWAITING_REVIEWER,
    roundNumber = 1,
  ) => ({
    id,
    projectId,
    authorId: userId[author],
    assigneeId: assignee === null ? null : userId[assignee],
    branchId,
    status,
    roundNumber,
    createdAt: atSeconds(createdAt),
    updatedAt: atSeconds(createdAt),
  });
  await db
    .insert(mergeRequests)
    .values([
      mrRow(mrOwner, "owner", null, bOwner, 300, PENDING_ASSIGNMENT),
      mrRow(mrAuthor, "author", "reviewer", bAuthor, 100, IN_REVIEW_AWAITING_REVIEWER, 2),
      mrRow(mrOther, "other", "reviewer", bOther, 400),
      mrRow(mrNewer, "other", "reviewer", bOther, 500, PENDING_ASSIGNMENT),
    ]);
  await db.insert(mergeRequestCollaborators).values([{ mrId: mrOther, userId: userId.collab }]);
  await db.insert(mergeRequestRounds).values([
    {
      id: `${mrAuthor}-round-1`,
      mrId: mrAuthor,
      roundNumber: 1,
      createdAt: atSeconds(100),
      voidedAt: atSeconds(250),
      voidedByEvent: "resubmit",
      headRevisionInternal: commitA1,
    },
    {
      id: `${mrAuthor}-round-2`,
      mrId: mrAuthor,
      roundNumber: 2,
      createdAt: atSeconds(260),
      headRevisionInternal: commitA2,
    },
    {
      id: `${mrOther}-round-1`,
      mrId: mrOther,
      roundNumber: 1,
      createdAt: atSeconds(400),
      headRevisionInternal: null,
    },
  ]);

  return {
    slug,
    projectId,
    userId,
    bOwner,
    bAuthor,
    bOther,
    mrOwner,
    mrAuthor,
    mrOther,
    mrNewer,
    ids,
  };
}

async function cleanupPrefix(handle: DatabaseHandle, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  await handle.db.delete(sessions).where(like(sessions.userId, pattern));
  const targets =
    "paragraph_versions:project_id,paragraphs:project_id,merge_request_collaborators:mr_id," +
    "merge_request_rounds:mr_id,merge_requests:project_id,branch_commits:branch_id," +
    "branches:project_id,project_members:project_id,projects:id,users:id";
  await handle.pool.query(`alter table "public"."paragraph_versions" disable trigger user`);
  try {
    for (const target of targets.split(",")) {
      const [table, column] = target.split(":");
      await handle.pool.query(`delete from "public"."${table}" where ${column} like $1`, [pattern]);
    }
  } finally {
    await handle.pool.query(`alter table "public"."paragraph_versions" enable trigger user`);
  }
}

type Scenario = Awaited<ReturnType<typeof seedScenario>>;

suite("分支列表 / 项目设置 / 轮次对比：可见性、权限与投影", () => {
  const prefix = createPrefix("main");
  const archivedPrefix = createPrefix("archived");
  let handle: DatabaseHandle | undefined;
  let release: (() => Promise<void>) | undefined;
  let scenario: Scenario;
  let archived: Scenario;
  const authByUser = new Map<string, AuthHeaders>();
  const cookieByUser = new Map<string, string>();

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    release = await acquireContentLock(handle);
    await cleanupPrefix(handle, prefix);
    await cleanupPrefix(handle, archivedPrefix);
    scenario = await seedScenario(database().db, prefix);
    archived = await seedScenario(database().db, archivedPrefix, true);
    const context = installWriteRuntime(database().db);
    for (const s of [scenario, archived]) {
      for (const userId of Object.values(s.userId)) {
        const auth = await authFor(context, userId);
        authByUser.set(userId, auth);
        cookieByUser.set(userId, auth.cookie);
      }
    }
  }, 60_000);

  afterAll(async () => {
    setAuthRuntime(null);
    if (handle !== undefined) {
      await cleanupPrefix(handle, prefix);
      await cleanupPrefix(handle, archivedPrefix);
      await release?.();
      await handle.pool.end();
    }
    await closeServiceDatabase();
  }, 60_000);

  function branchesRequest(
    identity: Identity | null,
    slug: string,
    rid: string,
    query = "",
    from: Scenario = scenario,
  ): Promise<Response> {
    const cookie = identity === null ? undefined : cookieByUser.get(from.userId[identity]);
    return getBranchesRoute(
      getRequest(`/api/projects/${encodeURIComponent(slug)}/branches${query}`, rid, cookie),
      { params: Promise.resolve({ slug }) },
    );
  }

  function roundsRequest(
    identity: Identity | null,
    slug: string,
    mrId: string,
    rid: string,
    from: Scenario = scenario,
  ): Promise<Response> {
    const cookie = identity === null ? undefined : cookieByUser.get(from.userId[identity]);
    return getRoundsRoute(
      getRequest(
        `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}/rounds`,
        rid,
        cookie,
      ),
      { params: Promise.resolve({ slug, mrId }) },
    );
  }

  function patchRequest(
    identity: Identity | null,
    slug: string,
    rid: string,
    body: unknown,
    withCsrf = true,
    from: Scenario = scenario,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      "X-Request-Id": rid,
      "Content-Type": "application/json",
    };
    if (identity !== null) {
      const auth = authByUser.get(from.userId[identity]);
      if (auth === undefined) throw new Error("缺少测试会话");
      headers["Cookie"] = auth.cookie;
      if (withCsrf) headers["X-CSRF-Token"] = auth.csrfToken;
    }
    return patchProjectRoute(
      new Request(`http://localhost/api/projects/${slug}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ slug }) },
    );
  }

  it("B1/B2 分支列表：可见集合按身份裁剪、倒序、latest_mr 只取可见 MR、列表信封分页", async () => {
    const expected: Record<Identity, string[]> = {
      owner: [scenario.bOther, scenario.bAuthor, scenario.bOwner],
      author: [scenario.bAuthor],
      collab: [scenario.bOther],
      reviewer: [scenario.bOther, scenario.bAuthor],
      other: [scenario.bOther],
      outsider: [],
    };
    for (const identity of IDS) {
      const rid = `rid-branches-${identity}`;
      const response = await branchesRequest(identity, scenario.slug, rid);
      expect(response.status).toBe(200);
      expectCommonHeaders(response, rid);
      const body = await readJsonRecord(response);
      expect(sortedKeys(body)).toEqual(["items", "next_cursor", "snapshot_token", "total"]);
      expect(body["total"]).toBe(expected[identity].length);
      const items = body["items"] as Array<Record<string, unknown>>;
      expect(items.map((item) => item["branch_id"])).toEqual(expected[identity]);
      for (const item of items) {
        expect(sortedKeys(item)).toEqual(ITEM_KEYS);
      }
    }
    for (const identity of ["outsider", null] as const) {
      const rid = `rid-branches-invisible-${identity ?? "anonymous"}`;
      await expectRouteError(
        await branchesRequest(identity, scenario.slug, rid),
        404,
        ERROR_CODES.not_found,
        rid,
      );
    }

    const collabBody = await readJsonRecord(
      await branchesRequest("collab", scenario.slug, "rid-branches-collab-latest"),
    );
    const collabItems = collabBody["items"] as Array<Record<string, unknown>>;
    // 协作者看不到未授权的较新 MR（mrNewer），latest_mr 只能取自己可见的 mrOther。
    expect(collabItems[0]?.["latest_mr"]).toEqual({
      mr_id: scenario.mrOther,
      status: IN_REVIEW_AWAITING_REVIEWER,
      round_number: 1,
    });
    expect(collabItems[0]?.["writable"]).toBe(false);
    const ownerBody = await readJsonRecord(
      await branchesRequest("owner", scenario.slug, "rid-branches-owner-detail"),
    );
    const ownerItems = ownerBody["items"] as Array<Record<string, unknown>>;
    const ownerBranch = ownerItems.find((item) => item["branch_id"] === scenario.bOwner);
    expect(ownerBranch?.["writable"]).toBe(true);
    expect(ownerBranch?.["owner_display_name"]).toBe(`${prefix}-${scenario.userId.owner}`);
    const otherBranch = ownerItems.find((item) => item["branch_id"] === scenario.bOther);
    expect((otherBranch?.["latest_mr"] as Record<string, unknown>)["mr_id"]).toBe(scenario.mrNewer);

    // 翻页：page_size=1 逐页并集等于可见集合、total 同源，cursor 缺 snapshot_token 返 invalid_cursor。
    const p1Rid = "rid-branches-page-1";
    const page1 = await readJsonRecord(
      await branchesRequest("owner", scenario.slug, p1Rid, "?page_size=1"),
    );
    expect(page1["total"]).toBe(3);
    const cursor = page1["next_cursor"] as string;
    const snapshot = page1["snapshot_token"] as string;
    const seen: string[] = [
      (page1["items"] as Array<Record<string, unknown>>)[0]?.["branch_id"] as string,
    ];
    let nextCursor: string | null = cursor;
    while (nextCursor !== null) {
      const page = await readJsonRecord(
        await branchesRequest(
          "owner",
          scenario.slug,
          `rid-branches-next-${seen.length}`,
          `?page_size=1&cursor=${encodeURIComponent(nextCursor)}&snapshot_token=${encodeURIComponent(snapshot)}`,
        ),
      );
      for (const item of page["items"] as Array<Record<string, unknown>>) {
        seen.push(item["branch_id"] as string);
      }
      nextCursor = page["next_cursor"] as string | null;
    }
    expect(seen).toEqual(expected.owner);
    const badRid = "rid-branches-no-snapshot";
    await expectRouteError(
      await branchesRequest(
        "owner",
        scenario.slug,
        badRid,
        `?cursor=${encodeURIComponent(cursor)}`,
      ),
      400,
      ERROR_CODES.invalid_cursor,
      badRid,
    );
  });

  it("B1 归档项目读分支列表返 410 project_archived", async () => {
    const rid = "rid-branches-archived";
    await expectRouteError(
      await branchesRequest("owner", archived.slug, rid, "", archived),
      410,
      ERROR_CODES.project_archived,
      rid,
    );
  });

  it("B3 项目设置：主编可改、非主编 403、不可见 404、未登录 401、CSRF 403、校验 400，不改版本号", async () => {
    const before = await database()
      .db.select({ permissionVersion: users.permissionVersion })
      .from(users)
      .where(eq(users.id, scenario.userId.owner));
    const beforeProject = await database()
      .db.select({ token: projects.mainRevisionToken })
      .from(projects)
      .where(eq(projects.id, scenario.projectId));

    const okRid = "rid-settings-ok";
    const okResponse = await patchRequest("owner", scenario.slug, okRid, {
      name: "新项目名称",
      intro: "新的简介",
    });
    expect(okResponse.status).toBe(200);
    expectCommonHeaders(okResponse, okRid);
    const okBody = await readJsonRecord(okResponse);
    expect(sortedKeys(okBody)).toEqual([
      "archived",
      "intro",
      "name",
      "read_only",
      "slug",
      "viewer_roles",
    ]);
    expect(okBody).toEqual({
      slug: scenario.slug,
      name: "新项目名称",
      intro: "新的简介",
      archived: false,
      read_only: false,
      viewer_roles: [OWNER_ROLE],
    });
    const overview = await readJsonRecord(
      await getProjectRoute(getRequest(`/api/projects/${scenario.slug}`, "rid-settings-overview"), {
        params: Promise.resolve({ slug: scenario.slug }),
      }),
    );
    expect(overview["name"]).toBe("新项目名称");
    expect(overview["intro"]).toBe("新的简介");

    const clearRid = "rid-settings-clear-intro";
    const cleared = await readJsonRecord(
      await patchRequest("owner", scenario.slug, clearRid, { name: "新项目名称", intro: null }),
    );
    expect(cleared["intro"]).toBeNull();

    const errRid = "rid-settings-forbidden";
    await expectWriteError(
      await patchRequest("author", scenario.slug, errRid, { name: "改名", intro: null }),
      403,
      ERROR_CODES.forbidden,
      errRid,
    );
    const outsiderRid = "rid-settings-outsider";
    await expectWriteError(
      await patchRequest("outsider", scenario.slug, outsiderRid, { name: "改名", intro: null }),
      403,
      ERROR_CODES.forbidden,
      outsiderRid,
    );

    const anonRid = "rid-settings-anon";
    await expectWriteError(
      await patchRequest(null, scenario.slug, anonRid, { name: "改名", intro: null }),
      401,
      ERROR_CODES.unauthenticated,
      anonRid,
    );

    const csrfRid = "rid-settings-csrf";
    await expectWriteError(
      await patchRequest("owner", scenario.slug, csrfRid, { name: "改名", intro: null }, false),
      403,
      ERROR_CODES.forbidden,
      csrfRid,
    );

    const invalidBodies: unknown[] = [
      { name: "   ", intro: null },
      { name: "x".repeat(129), intro: null },
      { name: "合法", intro: "x".repeat(513) },
      { name: "合法", intro: null, slug: "changed" },
    ];
    for (const [index, body] of invalidBodies.entries()) {
      const rid = `rid-settings-invalid-${index}`;
      await expectWriteError(
        await patchRequest("owner", scenario.slug, rid, body),
        400,
        ERROR_CODES.invalid_request,
        rid,
      );
    }

    const archRid = "rid-settings-archived";
    await expectWriteError(
      await patchRequest(
        "owner",
        archived.slug,
        archRid,
        { name: "改名", intro: null },
        true,
        archived,
      ),
      410,
      ERROR_CODES.project_archived,
      archRid,
    );

    const after = await database()
      .db.select({ permissionVersion: users.permissionVersion })
      .from(users)
      .where(eq(users.id, scenario.userId.owner));
    const afterProject = await database()
      .db.select({ token: projects.mainRevisionToken })
      .from(projects)
      .where(eq(projects.id, scenario.projectId));
    expect(after[0]?.permissionVersion).toBe(before[0]?.permissionVersion);
    expect(afterProject[0]?.token).toBe(beforeProject[0]?.token);
  });

  it("B4/B5 轮次对比：键集、轮次升序、voided、段落快照不可变与可见性", async () => {
    for (const identity of ["owner", "author", "reviewer"] as const) {
      const rid = `rid-rounds-${identity}`;
      const response = await roundsRequest(identity, scenario.slug, scenario.mrAuthor, rid);
      expect(response.status).toBe(200);
      expectCommonHeaders(response, rid);
      const body = await readJsonRecord(response);
      expect(sortedKeys(body)).toEqual(["mr_id", "rounds"]);
      expect(body["mr_id"]).toBe(scenario.mrAuthor);
      const rounds = body["rounds"] as Array<Record<string, unknown>>;
      expect(rounds.map((round) => round["round_number"])).toEqual([1, 2]);
      for (const round of rounds) expect(sortedKeys(round)).toEqual(ROUND_KEYS);
      expect(rounds[0]?.["voided"]).toBe(true);
      expect(rounds[0]?.["voided_at"]).toBe(atSeconds(250).toISOString());
      expect(rounds[0]?.["paragraphs"]).toEqual([
        { paragraph_id: scenario.ids.p0, position: 0, content: "第一段" },
        { paragraph_id: scenario.ids.p1, position: 1, content: "第二段" },
      ]);
      expect(rounds[1]?.["voided"]).toBe(false);
      expect(rounds[1]?.["voided_at"]).toBeNull();
      expect(rounds[1]?.["paragraphs"]).toEqual([
        { paragraph_id: scenario.ids.p0, position: 0, content: "第一段改" },
        { paragraph_id: scenario.ids.p2, position: 2, content: "新段落" },
      ]);
      for (const round of rounds) {
        for (const paragraph of round["paragraphs"] as Array<Record<string, unknown>>) {
          expect(sortedKeys(paragraph)).toEqual(PARAGRAPH_KEYS);
        }
      }
    }
    for (const identity of ["collab", "other", "outsider", null] as const) {
      const rid = `rid-rounds-invisible-${identity ?? "anonymous"}`;
      await expectRouteError(
        await roundsRequest(identity, scenario.slug, scenario.mrAuthor, rid),
        404,
        ERROR_CODES.not_found,
        rid,
      );
    }
    const crossRid = "rid-rounds-cross-project";
    await expectRouteError(
      await roundsRequest("owner", scenario.slug, archived.mrAuthor, crossRid),
      404,
      ERROR_CODES.not_found,
      crossRid,
    );
    const archRid = "rid-rounds-archived";
    await expectRouteError(
      await roundsRequest("owner", archived.slug, archived.mrAuthor, archRid, archived),
      410,
      ERROR_CODES.project_archived,
      archRid,
    );
  });

  it("B5 单轮 MR 返回单元素 rounds、无分支提交时段落为空，重复读取快照稳定", async () => {
    const rid = "rid-rounds-single";
    const body = await readJsonRecord(
      await roundsRequest("reviewer", scenario.slug, scenario.mrOther, rid),
    );
    const rounds = body["rounds"] as Array<Record<string, unknown>>;
    expect(rounds).toHaveLength(1);
    expect(rounds[0]?.["round_number"]).toBe(1);
    expect(rounds[0]?.["voided"]).toBe(false);
    expect(rounds[0]?.["paragraphs"]).toEqual([]);

    const first = await readJsonRecord(
      await roundsRequest("owner", scenario.slug, scenario.mrAuthor, "rid-rounds-stable-1"),
    );
    const second = await readJsonRecord(
      await roundsRequest("owner", scenario.slug, scenario.mrAuthor, "rid-rounds-stable-2"),
    );
    expect(second).toEqual(first);
    const rows = await database()
      .db.select({ sourceId: paragraphVersions.sourceId })
      .from(paragraphVersions)
      .where(eq(paragraphVersions.projectId, scenario.projectId));
    expect(new Set(rows.map((row) => row.sourceId)).size).toBe(2);
  });
});
