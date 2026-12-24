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
const MEMBER_ITEM_KEYS = ["display_name", "joined_at", "roles", "user_id"];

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
});
