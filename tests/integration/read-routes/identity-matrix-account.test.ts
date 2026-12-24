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

const LIST_KEYS = ["items", "next_cursor", "snapshot_token", "total"];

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

  function publicRequest(label: IdentityLabel, slug: string, rid: string): Promise<Response> {
    return getPublicProject(
      getRequest(`/api/public/projects/${encodeURIComponent(slug)}`, rid, identity(label).cookie),
      { params: Promise.resolve({ slug }) },
    );
  }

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
});
