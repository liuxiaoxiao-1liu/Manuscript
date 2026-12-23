/**
 * 待处理邀请列表读路由集成测试（01 §5 第 17 行、01 §5.1、02 §7、§10、§11）。
 *
 * - 收到的（`GET /api/invitations`）：跨项目视图，仅本人邮箱的 pending 邀请，未登录 401；
 * - 发出的（`GET /api/projects/[slug]/invitations`）：仅主编可见，其他身份与未登录均 404，归档 410；
 * - 两项都不含邀请令牌（明文与哈希），按 `expires_at` 升序并支持游标分页。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { invitations } from "@db/schema";
import type { InviteRole } from "@contracts/enums";
import { INVITE_ROLE } from "@contracts/enums";
import { ERROR_CODES } from "@server/http";
import { closeServiceDatabase } from "@server/services";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { GET as getReceivedInvitations } from "../../../app/api/invitations/route";
import { GET as getSentInvitations } from "../../../app/api/projects/[slug]/invitations/route";
import {
  createCommandPrefix,
  seedProject,
  type SeedProjectResult,
} from "../commands-membership/support/fixtures";
import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  cleanupReadPrefix,
  expectCommonHeaders,
  expectRouteError,
  getRequest,
  installReadRouteRuntime,
  issueCookie,
  readJsonRecord,
  sortedKeys,
} from "./support";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const LIST_KEYS = ["items", "next_cursor", "snapshot_token", "total"];
const RECEIVED_ITEM_KEYS = [
  "created_at",
  "expires_at",
  "invitation_id",
  "project_id",
  "project_name",
  "project_slug",
  "role",
];
const SENT_ITEM_KEYS = ["created_at", "expires_at", "invitation_id", "normalized_value", "role"];
const [INVITE_AUTHOR, INVITE_REVIEWER] = INVITE_ROLE;

let counter = 0;
function nextRid(label: string): string {
  counter += 1;
  return `rid-inv-list-${label}-${counter}`;
}

suite("待处理邀请列表读路由：收到的 / 发出的", () => {
  const prefix = createCommandPrefix("inv-list");
  const archivedPrefix = createCommandPrefix("inv-list-archived");
  let handle: DatabaseHandle | undefined;
  let fixture: SeedProjectResult;
  let archivedFixture: SeedProjectResult;
  const cookieByUser = new Map<string, string>();

  // 过期时间相对真实时钟：服务层默认 `now = new Date()`，不能依赖固定的 BASE_TIME。
  const base = Date.now();
  const atHours = (hours: number): Date => new Date(base + hours * 60 * 60 * 1000);
  const expiresP1 = atHours(2);
  const expiresP2 = atHours(3);
  const expiresRevoked = atHours(4);
  const expiresUsed = atHours(5);
  const expiresOtherEmail = atHours(6);
  const expiresPhone = atHours(7);
  const expiresExpired = atHours(-1);

  const ids = {
    p1: `${prefix}-inv-p1`,
    p2: `${prefix}-inv-p2`,
    expired: `${prefix}-inv-expired`,
    revoked: `${prefix}-inv-revoked`,
    used: `${prefix}-inv-used`,
    otherEmail: `${prefix}-inv-other-email`,
    phone: `${prefix}-inv-phone`,
  };

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    fixture = await seedProject(database().db, prefix, { includeOtherAuthor: true });
    archivedFixture = await seedProject(database().db, archivedPrefix, { archived: true });

    const invitationRow = (
      id: string,
      projectId: string,
      input: {
        readonly normalizedValue: string;
        readonly role: InviteRole;
        readonly expiresAt: Date;
        readonly identityType?: string;
        readonly usedAt?: Date | null;
        readonly revokedAt?: Date | null;
        readonly createdAt?: Date;
      },
    ) => ({
      id,
      projectId,
      tokenHash: `${prefix}-token-hash-${id}`,
      inviteeIdentityType: input.identityType ?? "email",
      normalizedValue: input.normalizedValue,
      role: input.role,
      expiresAt: input.expiresAt,
      usedAt: input.usedAt ?? null,
      revokedAt: input.revokedAt ?? null,
      createdAt: input.createdAt ?? new Date(base - 60 * 60 * 1000),
    });

    await database()
      .db.insert(invitations)
      .values([
        invitationRow(ids.p1, fixture.projectId, {
          normalizedValue: `${fixture.authorId}@example.test`,
          role: INVITE_AUTHOR,
          expiresAt: expiresP1,
        }),
        invitationRow(ids.p2, fixture.projectId, {
          normalizedValue: `${fixture.authorId}@example.test`,
          role: INVITE_REVIEWER,
          expiresAt: expiresP2,
        }),
        invitationRow(ids.expired, fixture.projectId, {
          normalizedValue: `${fixture.authorId}@example.test`,
          role: INVITE_AUTHOR,
          expiresAt: expiresExpired,
        }),
        invitationRow(ids.revoked, fixture.projectId, {
          normalizedValue: `${fixture.authorId}@example.test`,
          role: INVITE_AUTHOR,
          expiresAt: expiresRevoked,
          revokedAt: new Date(base - 60 * 1000),
        }),
        invitationRow(ids.used, fixture.projectId, {
          normalizedValue: `${fixture.authorId}@example.test`,
          role: INVITE_AUTHOR,
          expiresAt: expiresUsed,
          usedAt: new Date(base - 60 * 1000),
        }),
        invitationRow(ids.otherEmail, fixture.projectId, {
          normalizedValue: `${fixture.outsiderId}@example.test`,
          role: INVITE_AUTHOR,
          expiresAt: expiresOtherEmail,
        }),
        invitationRow(ids.phone, fixture.projectId, {
          normalizedValue: `${prefix}-phone-value`,
          role: INVITE_AUTHOR,
          expiresAt: expiresPhone,
          identityType: "phone",
        }),
        invitationRow(`${archivedPrefix}-inv-a`, archivedFixture.projectId, {
          normalizedValue: `${archivedFixture.authorId}@example.test`,
          role: INVITE_AUTHOR,
          expiresAt: expiresP1,
        }),
      ]);

    const context = installReadRouteRuntime(database().db);
    for (const [label, userId] of [
      ["owner", fixture.ownerId],
      ["author", fixture.authorId],
      ["reviewer", fixture.reviewerId],
      ["outsider", fixture.outsiderId],
      ["archivedOwner", archivedFixture.ownerId],
    ] as const) {
      cookieByUser.set(label, await issueCookie(context, userId));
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

  function cookieOf(label: string): string | undefined {
    return cookieByUser.get(label);
  }

  function receivedRequest(query: string, rid: string, label?: string): Promise<Response> {
    return getReceivedInvitations(
      getRequest(
        `/api/invitations${query}`,
        rid,
        label === undefined ? undefined : cookieOf(label),
      ),
    );
  }

  function sentRequest(
    slug: string,
    query: string,
    rid: string,
    label?: string,
  ): Promise<Response> {
    return getSentInvitations(
      getRequest(
        `/api/projects/${encodeURIComponent(slug)}/invitations${query}`,
        rid,
        label === undefined ? undefined : cookieOf(label),
      ),
      { params: Promise.resolve({ slug }) },
    );
  }

  async function receivedBody(label: string, query = ""): Promise<Record<string, unknown>> {
    const rid = nextRid(`received-${label}`);
    const response = await receivedRequest(query, rid, label);
    expect(response.status).toBe(200);
    expectCommonHeaders(response, rid);
    return readJsonRecord(response);
  }

  async function sentBody(label: string, query = ""): Promise<Record<string, unknown>> {
    const rid = nextRid(`sent-${label}`);
    const response = await sentRequest(fixture.slug, query, rid, label);
    expect(response.status).toBe(200);
    expectCommonHeaders(response, rid);
    return readJsonRecord(response);
  }

  it("收到的：只含本人邮箱的 pending 邀请，按 expires_at 升序，过期/撤销/已用/他人邮箱不出现", async () => {
    const body = await receivedBody("author");
    expect(sortedKeys(body)).toEqual(LIST_KEYS);
    expect(body["total"]).toBe(2);
    expect(body["next_cursor"]).toBeNull();
    const items = body["items"] as Array<Record<string, unknown>>;
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(sortedKeys(item)).toEqual(RECEIVED_ITEM_KEYS);
      expect(item["project_id"]).toBe(fixture.projectId);
      expect(item["project_slug"]).toBe(fixture.slug);
      expect(item["project_name"]).toBe(`${prefix} 项目`);
    }
    expect(items.map((item) => item["invitation_id"])).toEqual([ids.p1, ids.p2]);
    expect(items.map((item) => item["role"])).toEqual([INVITE_AUTHOR, INVITE_REVIEWER]);
    expect(items.map((item) => item["expires_at"])).toEqual([
      expiresP1.toISOString(),
      expiresP2.toISOString(),
    ]);
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain(`${prefix}-token-hash`);
    expect(serialized).not.toContain("token_hash");
  });

  it("收到的：未登录 401 unauthenticated；分页并集等于可见集合", async () => {
    const anonymousRid = nextRid("received-anonymous");
    const anonymous = await receivedRequest("", anonymousRid);
    await expectRouteError(anonymous, 401, ERROR_CODES.unauthenticated, anonymousRid);

    const first = await receivedBody("author", "?page_size=1");
    expect(first["total"]).toBe(2);
    expect(
      (first["items"] as Array<Record<string, unknown>>).map((item) => item["invitation_id"]),
    ).toEqual([ids.p1]);
    const cursor = first["next_cursor"] as string;
    const snapshotToken = first["snapshot_token"] as string;

    const second = await receivedBody(
      "author",
      `?page_size=1&cursor=${encodeURIComponent(cursor)}&snapshot_token=${encodeURIComponent(snapshotToken)}`,
    );
    expect(second["total"]).toBe(2);
    expect(
      (second["items"] as Array<Record<string, unknown>>).map((item) => item["invitation_id"]),
    ).toEqual([ids.p2]);
    expect(second["snapshot_token"]).toBe(snapshotToken);
    expect(second["next_cursor"]).toBeNull();
  });

  it("收到的：页大小越界、未知查询参数、带游标缺 snapshot_token 返对应业务码", async () => {
    const exceededRid = nextRid("received-exceeded");
    const exceeded = await receivedRequest("?page_size=101", exceededRid, "author");
    await expectRouteError(exceeded, 400, ERROR_CODES.page_size_exceeded, exceededRid);

    const unknownRid = nextRid("received-unknown");
    const unknown = await receivedRequest("?foo=1", unknownRid, "author");
    await expectRouteError(unknown, 400, ERROR_CODES.invalid_request, unknownRid);

    const first = await receivedBody("author", "?page_size=1");
    const cursor = first["next_cursor"] as string;
    const missingRid = nextRid("received-missing-snapshot");
    const missing = await receivedRequest(
      `?page_size=1&cursor=${encodeURIComponent(cursor)}`,
      missingRid,
      "author",
    );
    await expectRouteError(missing, 400, ERROR_CODES.invalid_cursor, missingRid);
  });

  it("发出的：主编可见项目的 pending 邀请（含非 email 遗留数据），不含 token", async () => {
    const body = await sentBody("owner");
    expect(sortedKeys(body)).toEqual(LIST_KEYS);
    expect(body["total"]).toBe(4);
    expect(body["next_cursor"]).toBeNull();
    const items = body["items"] as Array<Record<string, unknown>>;
    expect(items).toHaveLength(4);
    for (const item of items) {
      expect(sortedKeys(item)).toEqual(SENT_ITEM_KEYS);
    }
    expect(items.map((item) => item["invitation_id"])).toEqual([
      ids.p1,
      ids.p2,
      ids.otherEmail,
      ids.phone,
    ]);
    expect(items.map((item) => item["normalized_value"])).toEqual([
      `${fixture.authorId}@example.test`,
      `${fixture.authorId}@example.test`,
      `${fixture.outsiderId}@example.test`,
      `${prefix}-phone-value`,
    ]);
    expect(items.map((item) => item["role"])).toEqual([
      INVITE_AUTHOR,
      INVITE_REVIEWER,
      INVITE_AUTHOR,
      INVITE_AUTHOR,
    ]);
    expect(items.map((item) => item["expires_at"])).toEqual([
      expiresP1.toISOString(),
      expiresP2.toISOString(),
      expiresOtherEmail.toISOString(),
      expiresPhone.toISOString(),
    ]);
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain(`${prefix}-token-hash`);
    expect(serialized).not.toContain("token_hash");
  });

  it("发出的：非主编与未登录同形 404 not_found，归档项目 410", async () => {
    for (const label of ["author", "reviewer", "outsider"] as const) {
      const rid = nextRid(`sent-${label}`);
      const response = await sentRequest(fixture.slug, "", rid, label);
      await expectRouteError(response, 404, ERROR_CODES.not_found, rid);
    }

    const anonymousRid = nextRid("sent-anonymous");
    const anonymous = await sentRequest(fixture.slug, "", anonymousRid);
    await expectRouteError(anonymous, 404, ERROR_CODES.not_found, anonymousRid);

    const archivedRid = nextRid("sent-archived");
    const archived = await sentRequest(archivedFixture.slug, "", archivedRid, "archivedOwner");
    await expectRouteError(archived, 410, ERROR_CODES.project_archived, archivedRid);
  });

  it("发出的：按 expires_at 升序翻页、页大小越界与未知查询参数各自返对应业务码", async () => {
    const first = await sentBody("owner", "?page_size=2");
    expect(first["total"]).toBe(4);
    expect(
      (first["items"] as Array<Record<string, unknown>>).map((item) => item["invitation_id"]),
    ).toEqual([ids.p1, ids.p2]);
    const cursor = first["next_cursor"] as string;
    const snapshotToken = first["snapshot_token"] as string;

    const second = await sentBody(
      "owner",
      `?page_size=2&cursor=${encodeURIComponent(cursor)}&snapshot_token=${encodeURIComponent(snapshotToken)}`,
    );
    expect(second["total"]).toBe(4);
    expect(
      (second["items"] as Array<Record<string, unknown>>).map((item) => item["invitation_id"]),
    ).toEqual([ids.otherEmail, ids.phone]);
    expect(second["next_cursor"]).toBeNull();

    const exceededRid = nextRid("sent-exceeded");
    const exceeded = await sentRequest(fixture.slug, "?page_size=101", exceededRid, "owner");
    await expectRouteError(exceeded, 400, ERROR_CODES.page_size_exceeded, exceededRid);

    const unknownRid = nextRid("sent-unknown");
    const unknown = await sentRequest(fixture.slug, "?foo=1", unknownRid, "owner");
    await expectRouteError(unknown, 400, ERROR_CODES.invalid_request, unknownRid);
  });
});
