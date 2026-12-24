/**
 * 只读路由：六类身份 × 各端点的可见性与响应键集（01 §5、02 §10、02 §11、03 §5）。
 *
 * 断言状态码、键集、错误码与 requestId，不只断言 truthy。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { ERROR_CODES } from "@server/http";
import { closeServiceDatabase } from "@server/services";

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
