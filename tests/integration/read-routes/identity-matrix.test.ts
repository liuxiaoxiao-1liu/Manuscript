/**
 * 只读路由：六类身份 × 各端点的可见性与响应键集（01 §5、02 §10、02 §11、03 §5）。
 *
 * 断言状态码、键集、错误码与 requestId，不只断言 truthy。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { ERROR_CODES } from "@server/http";
import { closeServiceDatabase } from "@server/services";

import { GET as getMyProjects } from "../../../app/api/my-projects/route";
import { GET as getNotifications } from "../../../app/api/notifications/route";
import { GET as getProject } from "../../../app/api/projects/[slug]/route";
import { GET as getMembers } from "../../../app/api/projects/[slug]/members/route";
import { GET as getMrList } from "../../../app/api/projects/[slug]/merge-requests/route";
import { GET as getMrDetail } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/route";
import { GET as getPublicProject } from "../../../app/api/public/projects/[slug]/route";
import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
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
  sortedKeys,
} from "./support";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

type IdentityLabel = "owner" | "author" | "reviewer" | "collaborator" | "outsider" | "anonymous";

interface Identity {
  readonly label: IdentityLabel;
  readonly cookie: string | undefined;
  readonly roles: readonly string[];
}

const LOGGED_LABELS: readonly Exclude<IdentityLabel, "anonymous">[] = [
  "owner",
  "author",
  "reviewer",
  "collaborator",
  "outsider",
];

const MR_TOTALS: Readonly<Partial<Record<IdentityLabel, number>>> = {
  owner: 6,
  author: 5,
  reviewer: 3,
  collaborator: 1,
};

const MR_RELATIONS: Readonly<Partial<Record<IdentityLabel, string>>> = {
  owner: "owner",
  author: "author",
  reviewer: "assignee",
  collaborator: "collaborator",
};

const DETAIL_IDS: Readonly<
  Partial<
    Record<IdentityLabel, { readonly author: string | null; readonly assignee: string | null }>
  >
> = {
  owner: { author: "author", assignee: "reviewer" },
  author: { author: null, assignee: "reviewer" },
  reviewer: { author: "author", assignee: "reviewer" },
  collaborator: { author: null, assignee: null },
};

const OVERVIEW_KEYS = ["archived", "intro", "name", "read_only", "slug", "viewer_roles"];
const LIST_KEYS = ["items", "next_cursor", "snapshot_token", "total"];
const MR_ITEM_KEYS = [
  "close_reason",
  "created_at",
  "mr_id",
  "project_id",
  "round_number",
  "self_review",
  "status",
  "updated_at",
  "viewer_relation",
];
const DETAIL_KEYS = [
  ...MR_ITEM_KEYS,
  "assignee_id",
  "author_id",
  "main_revision_token",
  "viewer_relations",
].sort();
const MEMBER_ITEM_KEYS = ["joined_at", "roles", "user_id"];
const PROJECT_ITEM_KEYS = ["archived", "name", "project_id", "read_only", "roles", "slug"];
const NOTIFICATION_ITEM_KEYS = [
  "event_type",
  "notification_id",
  "occurred_at",
  "permanent",
  "project_id",
  "project_slug",
  "read",
  "resource_id",
  "resource_type",
];
const PUBLIC_KEYS = [
  "intro",
  "main_revision_token",
  "name",
  "paragraphs",
  "revision_token",
  "slug",
  "updated_at",
  "version_no",
];

suite("只读路由：六类身份 × 端点可见性与键集", () => {
  const prefix = createServicePrefix("route-matrix");
  const archivedPrefix = createServicePrefix("route-archived");
  let handle: DatabaseHandle | undefined;
  let scenario: ScenarioIds;
  let archived: ScenarioIds;
  let archivedOwnerCookie: string;
  const identities = new Map<IdentityLabel, Identity>();

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    scenario = await seedScenario(database().db, prefix);
    archived = await seedScenario(database().db, archivedPrefix, { archived: true });
    await seedRouteNotifications(database().db, scenario, prefix);
    const context = installReadRouteRuntime(database().db);

    const cookieByLabel = new Map<IdentityLabel, string>();
    for (const [label, userId] of [
      ["owner", scenario.ownerId],
      ["author", scenario.authorId],
      ["reviewer", scenario.reviewerId],
      ["collaborator", scenario.collaboratorId],
      ["outsider", scenario.outsiderId],
    ] as const) {
      cookieByLabel.set(label, await issueCookie(context, userId));
    }
    archivedOwnerCookie = await issueCookie(context, archived.ownerId);

    const roleByLabel: Record<IdentityLabel, readonly string[]> = {
      owner: ["OWNER"],
      author: ["AUTHOR"],
      reviewer: ["REVIEWER"],
      collaborator: ["AUTHOR"],
      outsider: [],
      anonymous: [],
    };
    for (const label of [...LOGGED_LABELS, "anonymous"] as IdentityLabel[]) {
      identities.set(label, {
        label,
        cookie: label === "anonymous" ? undefined : cookieByLabel.get(label),
        roles: roleByLabel[label],
      });
    }
  }, 60_000);

  afterAll(async () => {
    setAuthRuntime(null);
    if (handle !== undefined) {
      await cleanupReadPrefix(handle.db, prefix);
      await cleanupReadPrefix(handle.db, archivedPrefix);
      await handle.pool.end();
    }
    await closeServiceDatabase();
  }, 60_000);

  function identity(label: IdentityLabel): Identity {
    const found = identities.get(label);
    if (found === undefined) {
      throw new Error(`未装配身份：${label}`);
    }
    return found;
  }

  function projectRequest(label: IdentityLabel, slug: string, rid: string): Promise<Response> {
    return getProject(
      getRequest(`/api/projects/${encodeURIComponent(slug)}`, rid, identity(label).cookie),
      { params: Promise.resolve({ slug }) },
    );
  }

  function membersRequest(label: IdentityLabel, slug: string, rid: string): Promise<Response> {
    return getMembers(
      getRequest(`/api/projects/${encodeURIComponent(slug)}/members`, rid, identity(label).cookie),
      { params: Promise.resolve({ slug }) },
    );
  }

  function mrListRequest(
    label: IdentityLabel,
    slug: string,
    rid: string,
    query = "",
  ): Promise<Response> {
    return getMrList(
      getRequest(
        `/api/projects/${encodeURIComponent(slug)}/merge-requests${query}`,
        rid,
        identity(label).cookie,
      ),
      { params: Promise.resolve({ slug }) },
    );
  }

  function mrDetailRequest(
    label: IdentityLabel,
    slug: string,
    mrId: string,
    rid: string,
  ): Promise<Response> {
    return getMrDetail(
      getRequest(
        `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}`,
        rid,
        identity(label).cookie,
      ),
      { params: Promise.resolve({ slug, mrId }) },
    );
  }

  function publicRequest(label: IdentityLabel, slug: string, rid: string): Promise<Response> {
    return getPublicProject(
      getRequest(`/api/public/projects/${encodeURIComponent(slug)}`, rid, identity(label).cookie),
      { params: Promise.resolve({ slug }) },
    );
  }

  it("项目概览：六类身份都 200，白名单字段 + 自己的角色并集", async () => {
    for (const label of [...LOGGED_LABELS, "anonymous"] as IdentityLabel[]) {
      const rid = `rid-overview-${label}`;
      const response = await projectRequest(label, scenario.slug, rid);
      expect(response.status).toBe(200);
      expectCommonHeaders(response, rid);
      const body = await readJsonRecord(response);
      expect(sortedKeys(body)).toEqual(OVERVIEW_KEYS);
      expect(body["slug"]).toBe(scenario.slug);
      expect(body["name"]).toBe(scenario.name);
      expect(body["intro"]).toBe(scenario.intro);
      expect(body["archived"]).toBe(false);
      expect(body["read_only"]).toBe(false);
      expect(body["viewer_roles"]).toEqual(identity(label).roles);
    }
  });

  it("成员列表：仅主编 200，其余五类一律 404 not_found", async () => {
    const ownerRid = "rid-members-owner";
    const ownerResponse = await membersRequest("owner", scenario.slug, ownerRid);
    expect(ownerResponse.status).toBe(200);
    expectCommonHeaders(ownerResponse, ownerRid);
    const body = await readJsonRecord(ownerResponse);
    expect(sortedKeys(body)).toEqual(["items", "total"]);
    expect(body["total"]).toBe(5);
    const items = body["items"] as Array<Record<string, unknown>>;
    expect(items.map((item) => item["user_id"])).toEqual([
      scenario.ownerId,
      scenario.authorId,
      scenario.reviewerId,
      scenario.collaboratorId,
      scenario.otherAuthorId,
    ]);
    for (const item of items) {
      expect(sortedKeys(item)).toEqual(MEMBER_ITEM_KEYS);
    }
    expect(items.some((item) => item["user_id"] === scenario.removedId)).toBe(false);

    for (const label of [
      "author",
      "reviewer",
      "collaborator",
      "outsider",
      "anonymous",
    ] as IdentityLabel[]) {
      const rid = `rid-members-${label}`;
      const response = await membersRequest(label, scenario.slug, rid);
      await expectRouteError(response, 404, ERROR_CODES.not_found, rid);
    }
  });

  it("MR 列表：可见集合按身份裁剪，不可见一律 404", async () => {
    for (const label of [...LOGGED_LABELS, "anonymous"] as IdentityLabel[]) {
      const rid = `rid-mr-list-${label}`;
      const response = await mrListRequest(label, scenario.slug, rid);
      const expectedTotal = MR_TOTALS[label];
      if (expectedTotal === undefined) {
        await expectRouteError(response, 404, ERROR_CODES.not_found, rid);
        continue;
      }
      expect(response.status).toBe(200);
      expectCommonHeaders(response, rid);
      const body = await readJsonRecord(response);
      expect(sortedKeys(body)).toEqual(LIST_KEYS);
      expect(body["total"]).toBe(expectedTotal);
      const items = body["items"] as Array<Record<string, unknown>>;
      expect(items).toHaveLength(expectedTotal);
      for (const item of items) {
        expect(sortedKeys(item)).toEqual(MR_ITEM_KEYS);
        expect(item["project_id"]).toBe(scenario.projectId);
        expect(item["viewer_relation"]).toBe(MR_RELATIONS[label]);
      }
      if (label === "author") {
        expect(items.map((item) => item["mr_id"])).not.toContain(scenario.mrOtherAuthor);
      }
      if (label === "owner") {
        expect(items.map((item) => item["mr_id"])).toContain(scenario.mrOtherAuthor);
      }
      if (label === "collaborator") {
        expect(items.map((item) => item["mr_id"])).toEqual([scenario.mrInReview]);
      }
    }
  });

  it("MR 详情：viewer_relation 与角色归属按身份投影，不可见 404", async () => {
    for (const label of [...LOGGED_LABELS, "anonymous"] as IdentityLabel[]) {
      const rid = `rid-mr-detail-${label}`;
      const response = await mrDetailRequest(label, scenario.slug, scenario.mrInReview, rid);
      const relation = MR_RELATIONS[label];
      if (relation === undefined) {
        await expectRouteError(response, 404, ERROR_CODES.not_found, rid);
        continue;
      }
      expect(response.status).toBe(200);
      expectCommonHeaders(response, rid);
      const body = await readJsonRecord(response);
      expect(sortedKeys(body)).toEqual(DETAIL_KEYS);
      expect(body["mr_id"]).toBe(scenario.mrInReview);
      expect(body["status"]).toBe("in_review_awaiting_reviewer");
      expect(body["round_number"]).toBe(1);
      expect(body["self_review"]).toBe(false);
      expect(body["close_reason"]).toBeNull();
      expect(body["viewer_relation"]).toBe(relation);
      expect(body["viewer_relations"]).toEqual([relation]);
      expect(body["main_revision_token"]).toBe(`${prefix}-main-token`);
      const ids = DETAIL_IDS[label];
      expect(body["author_id"]).toBe(ids?.author === "author" ? scenario.authorId : ids?.author);
      expect(body["assignee_id"]).toBe(
        ids?.assignee === "reviewer" ? scenario.reviewerId : ids?.assignee,
      );
    }
  });

  it("我的项目：登录身份 200，未登录 401 unauthenticated", async () => {
    for (const label of LOGGED_LABELS) {
      const rid = `rid-my-projects-${label}`;
      const response = await getMyProjects(
        getRequest("/api/my-projects", rid, identity(label).cookie),
      );
      expect(response.status).toBe(200);
      expectCommonHeaders(response, rid);
      const body = await readJsonRecord(response);
      expect(sortedKeys(body)).toEqual(LIST_KEYS);
      const items = body["items"] as Array<Record<string, unknown>>;
      if (label === "outsider") {
        expect(body["total"]).toBe(0);
        expect(items).toEqual([]);
        continue;
      }
      expect(body["total"]).toBe(1);
      expect(items).toHaveLength(1);
      expect(sortedKeys(items[0] as Record<string, unknown>)).toEqual(PROJECT_ITEM_KEYS);
      expect(items[0]?.["project_id"]).toBe(scenario.projectId);
      expect(items[0]?.["roles"]).toEqual(identity(label).roles);
    }
    const anonymousRid = "rid-my-projects-anonymous";
    const anonymous = await getMyProjects(getRequest("/api/my-projects", anonymousRid));
    await expectRouteError(anonymous, 401, ERROR_CODES.unauthenticated, anonymousRid);
  });

  it("通知：登录身份 200 且顶层含 unread_count，未登录 401", async () => {
    const expectedCounts: Readonly<Record<string, readonly [number, number]>> = {
      owner: [0, 0],
      author: [3, 2],
      reviewer: [1, 1],
      collaborator: [0, 0],
      outsider: [0, 0],
    };
    for (const label of LOGGED_LABELS) {
      const rid = `rid-notifications-${label}`;
      const response = await getNotifications(
        getRequest("/api/notifications", rid, identity(label).cookie),
      );
      expect(response.status).toBe(200);
      expectCommonHeaders(response, rid);
      const body = await readJsonRecord(response);
      expect(sortedKeys(body)).toEqual([...LIST_KEYS, "unread_count"].sort());
      const [total, unread] = expectedCounts[label] ?? [0, 0];
      expect(body["total"]).toBe(total);
      expect(body["unread_count"]).toBe(unread);
      const items = body["items"] as Array<Record<string, unknown>>;
      expect(items).toHaveLength(total);
      for (const item of items) {
        expect(sortedKeys(item)).toEqual(NOTIFICATION_ITEM_KEYS);
        expect(item["project_id"]).toBe(scenario.projectId);
        expect(item["project_slug"]).toBe(scenario.slug);
      }
    }
    const anonymousRid = "rid-notifications-anonymous";
    const anonymous = await getNotifications(getRequest("/api/notifications", anonymousRid));
    await expectRouteError(anonymous, 401, ERROR_CODES.unauthenticated, anonymousRid);
  });

  it("公开页：免登录白名单 + 待接入登记，忽略会话角色", async () => {
    for (const label of ["anonymous", "owner"] as IdentityLabel[]) {
      const rid = `rid-public-${label}`;
      const response = await publicRequest(label, scenario.slug, rid);
      expect(response.status).toBe(200);
      expect(response.headers.get("X-Request-Id")).toBe(rid);
      expect(response.headers.get("Cache-Control")).toBe("public, max-age=0, must-revalidate");
      const body = await readJsonRecord(response);
      expect(sortedKeys(body)).toEqual(PUBLIC_KEYS);
      expect(body["slug"]).toBe(scenario.slug);
      expect(body["name"]).toBe(scenario.name);
      expect(body["intro"]).toBe(scenario.intro);
      expect(body["version_no"]).toBe(0);
      expect(body["main_revision_token"]).toBe(`${prefix}-main-token`);
      expect(body["revision_token"]).toBe(`${prefix}-main-token`);
      expect(typeof body["updated_at"]).toBe("string");
      expect(body["paragraphs"]).toEqual([]);
      expect(response.headers.get("ETag")).toBe(`"${prefix}-main-token"`);
      expect(body).not.toHaveProperty("archived");
      expect(body).not.toHaveProperty("viewer_roles");
    }
  });

  it("公开页：ETag 命中 If-None-Match 返 304，仍带 requestId 与 ETag", async () => {
    const rid = "rid-public-not-modified";
    const response = await getPublicProject(
      new Request(`http://localhost/api/public/projects/${scenario.slug}`, {
        method: "GET",
        headers: {
          "X-Request-Id": rid,
          "If-None-Match": `"${prefix}-main-token"`,
        },
      }),
      { params: Promise.resolve({ slug: scenario.slug }) },
    );
    expect(response.status).toBe(304);
    expect(response.headers.get("X-Request-Id")).toBe(rid);
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=0, must-revalidate");
    expect(response.headers.get("ETag")).toBe(`"${prefix}-main-token"`);
    expect(await response.text()).toBe("");
  });

  it("归档项目：基本信息与公开页 200，其余成员/MR 接口 410，不可见身份仍 404", async () => {
    const overview = await projectRequest("anonymous", archived.slug, "rid-archived-overview");
    expect(overview.status).toBe(200);
    const overviewBody = await readJsonRecord(overview);
    expect(overviewBody["archived"]).toBe(true);
    expect(overviewBody["read_only"]).toBe(true);

    const archivedOwner = (rid: string, cookie: string, path: string): Request =>
      getRequest(path, rid, cookie);
    const members = await getMembers(
      archivedOwner(
        "rid-archived-members",
        archivedOwnerCookie,
        `/api/projects/${archived.slug}/members`,
      ),
      { params: Promise.resolve({ slug: archived.slug }) },
    );
    await expectRouteError(members, 410, ERROR_CODES.project_archived, "rid-archived-members");

    const list = await getMrList(
      archivedOwner(
        "rid-archived-list",
        archivedOwnerCookie,
        `/api/projects/${archived.slug}/merge-requests`,
      ),
      { params: Promise.resolve({ slug: archived.slug }) },
    );
    await expectRouteError(list, 410, ERROR_CODES.project_archived, "rid-archived-list");

    const detail = await getMrDetail(
      archivedOwner(
        "rid-archived-detail",
        archivedOwnerCookie,
        `/api/projects/${archived.slug}/merge-requests/${archived.mrPending}`,
      ),
      { params: Promise.resolve({ slug: archived.slug, mrId: archived.mrPending }) },
    );
    await expectRouteError(detail, 410, ERROR_CODES.project_archived, "rid-archived-detail");

    const publicPage = await getPublicProject(
      getRequest(`/api/public/projects/${archived.slug}`, "rid-archived-public"),
      { params: Promise.resolve({ slug: archived.slug }) },
    );
    expect(publicPage.status).toBe(200);
    const archivedPublic = await readJsonRecord(publicPage);
    expect(archivedPublic["slug"]).toBe(archived.slug);
    expect(archivedPublic["main_revision_token"]).toBe(`${archivedPrefix}-main-token`);

    const outsiderList = await getMrList(
      getRequest(`/api/projects/${archived.slug}/merge-requests`, "rid-archived-outsider"),
      { params: Promise.resolve({ slug: archived.slug }) },
    );
    await expectRouteError(outsiderList, 404, ERROR_CODES.not_found, "rid-archived-outsider");
  });

  it("不存在的项目：各端点统一 404 not_found", async () => {
    const missingSlug = `${prefix}-missing`;
    const overview = await projectRequest("author", missingSlug, "rid-missing-overview");
    await expectRouteError(overview, 404, ERROR_CODES.not_found, "rid-missing-overview");

    const members = await membersRequest("owner", missingSlug, "rid-missing-members");
    await expectRouteError(members, 404, ERROR_CODES.not_found, "rid-missing-members");

    const list = await mrListRequest("author", missingSlug, "rid-missing-list");
    await expectRouteError(list, 404, ERROR_CODES.not_found, "rid-missing-list");

    const detail = await mrDetailRequest(
      "author",
      missingSlug,
      scenario.mrPending,
      "rid-missing-detail",
    );
    await expectRouteError(detail, 404, ERROR_CODES.not_found, "rid-missing-detail");

    const publicPage = await publicRequest("anonymous", missingSlug, "rid-missing-public");
    await expectRouteError(publicPage, 404, ERROR_CODES.not_found, "rid-missing-public");
  });
});
