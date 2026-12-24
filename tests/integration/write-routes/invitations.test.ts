/**
 * 写路由集成：邀请创建 / 撤销 / 兑换、成员并集与仅主编权限（01 §5–§8、02 §4/§7/§11）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { INVITE_ROLE, MR_STATUS } from "@contracts/enums";
import { closeServiceDatabase } from "@server/services";
import { sha256Hex } from "@server/auth/tokens";
import { ERROR_CODES } from "@server/http";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { POST as acceptInvitationRoute } from "../../../app/api/invitations/[token]/accept/route";
import { POST as createInvitationRoute } from "../../../app/api/projects/[slug]/invitations/route";
import { DELETE as revokeInvitationRoute } from "../../../app/api/projects/[slug]/invitations/[invitationId]/route";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  createCommandPrefix,
  expireInvitation,
  findInvitationRow,
  findMrRow,
  listActiveRolesForUser,
  markInvitationUsed,
  seedBranch,
  seedMr,
  seedProject,
  type SeedProjectResult,
} from "../commands-membership/support/fixtures";
import {
  authFor,
  cleanupWritePrefix,
  expectWriteError,
  expectWriteHeaders,
  installWriteRuntime,
  paramsOf,
  sortedKeys,
  writeRequest,
  type AuthHeaders,
} from "./support";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const [INVITE_AUTHOR] = INVITE_ROLE;

const STATUS_PENDING = MR_STATUS[0];
const STATUS_APPROVED_SELF = MR_STATUS[5];

const ACCEPT_KEYS = [
  "permission_version",
  "project_id",
  "role",
  "role_added",
  "was_already_member",
];
const CREATE_KEYS = [
  "expires_at",
  "identity_type",
  "invitation_id",
  "normalized_value",
  "project_id",
  "role",
  "token",
];
const REVOKE_KEYS = ["invitation_id", "replayed", "revoked"];

let counter = 0;
function nextId(prefix: string, label: string): string {
  counter += 1;
  return `${prefix}-${label}-${counter}`;
}

suite("写路由：邀请与成员管理", () => {
  const prefixes: string[] = [];
  let handle: DatabaseHandle | undefined;
  let context: ReturnType<typeof installWriteRuntime> | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  function runtime(): ReturnType<typeof installWriteRuntime> {
    if (context === undefined) {
      throw new Error("写路由运行时未装配");
    }
    return context;
  }

  async function seed(
    label: string,
    options: Parameters<typeof seedProject>[2] = {},
  ): Promise<SeedProjectResult> {
    const prefix = createCommandPrefix(`write-${label}`);
    prefixes.push(prefix);
    return seedProject(database().db, prefix, options);
  }

  async function createInvitation(
    fixture: SeedProjectResult,
    auth: AuthHeaders,
    overrides: {
      readonly role?: string;
      readonly normalizedValue?: string;
      readonly opId?: string;
      readonly requestId?: string;
    } = {},
  ): Promise<Response> {
    const body = {
      role: overrides.role ?? INVITE_AUTHOR,
      identity_type: "email",
      normalized_value: overrides.normalizedValue ?? `${fixture.authorId}@example.test`,
      expires_in_hours: 24,
    };
    return createInvitationRoute(
      writeRequest({
        method: "POST",
        path: `/api/projects/${encodeURIComponent(fixture.slug)}/invitations`,
        requestId: overrides.requestId ?? nextId(fixture.prefix, "rid-create"),
        auth,
        body,
        idempotencyKey: overrides.opId ?? nextId(fixture.prefix, "op-create"),
      }),
      paramsOf({ slug: fixture.slug }),
    );
  }

  async function createToken(
    fixture: SeedProjectResult,
    auth: AuthHeaders,
    overrides: { readonly role?: string; readonly normalizedValue?: string } = {},
  ): Promise<{ readonly invitationId: string; readonly token: string }> {
    const response = await createInvitation(fixture, auth, overrides);
    expectWriteHeaders(response, response.headers.get("X-Request-Id") ?? "");
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(sortedKeys(body)).toEqual(CREATE_KEYS);
    return {
      invitationId: String(body["invitation_id"]),
      token: String(body["token"]),
    };
  }

  async function accept(
    prefix: string,
    token: string,
    auth: AuthHeaders,
    requestId: string,
  ): Promise<Response> {
    return acceptInvitationRoute(
      writeRequest({
        method: "POST",
        path: `/api/invitations/${encodeURIComponent(token)}/accept`,
        requestId,
        auth,
        idempotencyKey: nextId(prefix, "op-accept"),
      }),
      paramsOf({ token }),
    );
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    context = installWriteRuntime(database().db);
  }, 30_000);

  afterAll(async () => {
    setAuthRuntime(null);
    if (handle !== undefined) {
      for (const prefix of prefixes) {
        await cleanupWritePrefix(handle.db, prefix);
      }
      await handle.pool.end();
    }
    await closeServiceDatabase();
  }, 60_000);

  it("创建并兑换邀请：返回 200 最小结果、不暴露令牌、触发 T16a 并重放统一 410", async () => {
    const fixture = await seed("accept-success", {
      includeAuthor: false,
      includeReviewer: false,
    });
    const branchId = `${fixture.prefix}-branch`;
    const mrId = `${fixture.prefix}-mr`;
    await seedBranch(database().db, {
      id: branchId,
      projectId: fixture.projectId,
      ownerId: fixture.ownerId,
    });
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.ownerId,
      branchId,
      status: STATUS_APPROVED_SELF,
      roundNumber: 1,
      approvedBaseToken: fixture.mainToken,
      wasSelfReview: true,
    });

    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const created = await createToken(fixture, ownerAuth);
    expect(created.token.length).toBeGreaterThanOrEqual(22);
    const row = await findInvitationRow(database().db, created.invitationId);
    expect(row?.tokenHash).toBe(sha256Hex(created.token));
    expect(row?.tokenHash).not.toBe(created.token);
    expect(row?.role).toBe(INVITE_AUTHOR);
    expect(row?.usedAt).toBeNull();
    expect(row?.revokedAt).toBeNull();

    const authorAuth = await authFor(runtime(), fixture.authorId);
    const requestId = nextId(fixture.prefix, "rid-accept");
    const response = await accept(fixture.prefix, created.token, authorAuth, requestId);
    expectWriteHeaders(response, requestId);
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(sortedKeys(body)).toEqual(ACCEPT_KEYS);
    expect(body["project_id"]).toBe(fixture.projectId);
    expect(body["role"]).toBe(INVITE_AUTHOR);
    expect(body["was_already_member"]).toBe(false);
    expect(body["role_added"]).toBe(true);
    expect(JSON.stringify(body)).not.toContain(created.token);

    expect(
      await listActiveRolesForUser(database().db, {
        projectId: fixture.projectId,
        userId: fixture.authorId,
      }),
    ).toEqual([INVITE_AUTHOR]);
    expect((await findInvitationRow(database().db, created.invitationId))?.usedAt).not.toBeNull();
    const mr = await findMrRow(database().db, mrId);
    expect(mr?.status).toBe(STATUS_PENDING);
    expect(mr?.roundNumber).toBe(2);
    expect(mr?.wasSelfReview).toBe(true);
    expect(mr?.approvedBaseToken).toBeNull();

    const replay = await accept(
      fixture.prefix,
      created.token,
      authorAuth,
      nextId(fixture.prefix, "rid-accept-replay"),
    );
    await expectWriteError(
      replay,
      410,
      ERROR_CODES.invite_invalid,
      replay.headers.get("X-Request-Id") ?? "",
    );
  });

  it("邀请失败统一 410 invite_invalid：过期、撤销、已用、身份不符、邮箱未验证", async () => {
    const fixture = await seed("accept-failures");
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const authorAuth = await authFor(runtime(), fixture.authorId);

    const expired = await createToken(fixture, ownerAuth);
    await expireInvitation(database().db, expired.invitationId);
    const expiredResponse = await accept(
      fixture.prefix,
      expired.token,
      authorAuth,
      nextId(fixture.prefix, "rid-expired"),
    );
    await expectWriteError(
      expiredResponse,
      410,
      ERROR_CODES.invite_invalid,
      expiredResponse.headers.get("X-Request-Id") ?? "",
    );

    const revoked = await createToken(fixture, ownerAuth);
    const revokeRequestId = nextId(fixture.prefix, "rid-revoke");
    const revokeResponse = await revokeInvitationRoute(
      writeRequest({
        method: "DELETE",
        path: `/api/projects/${encodeURIComponent(fixture.slug)}/invitations/${revoked.invitationId}`,
        requestId: revokeRequestId,
        auth: ownerAuth,
        idempotencyKey: nextId(fixture.prefix, "op-revoke"),
      }),
      paramsOf({ slug: fixture.slug, invitationId: revoked.invitationId }),
    );
    expectWriteHeaders(revokeResponse, revokeRequestId);
    expect(revokeResponse.status).toBe(200);
    const revokeBody = (await revokeResponse.json()) as Record<string, unknown>;
    expect(sortedKeys(revokeBody)).toEqual(REVOKE_KEYS);
    expect(revokeBody["revoked"]).toBe(true);
    expect(revokeBody["replayed"]).toBe(false);
    const revokedResponse = await accept(
      fixture.prefix,
      revoked.token,
      authorAuth,
      nextId(fixture.prefix, "rid-revoked-accept"),
    );
    await expectWriteError(
      revokedResponse,
      410,
      ERROR_CODES.invite_invalid,
      revokedResponse.headers.get("X-Request-Id") ?? "",
    );

    const used = await createToken(fixture, ownerAuth);
    await markInvitationUsed(database().db, used.invitationId);
    const usedResponse = await accept(
      fixture.prefix,
      used.token,
      authorAuth,
      nextId(fixture.prefix, "rid-used"),
    );
    await expectWriteError(
      usedResponse,
      410,
      ERROR_CODES.invite_invalid,
      usedResponse.headers.get("X-Request-Id") ?? "",
    );

    const mismatch = await createToken(fixture, ownerAuth, {
      normalizedValue: `${fixture.outsiderId}@example.test`,
    });
    const mismatchResponse = await accept(
      fixture.prefix,
      mismatch.token,
      authorAuth,
      nextId(fixture.prefix, "rid-mismatch"),
    );
    await expectWriteError(
      mismatchResponse,
      410,
      ERROR_CODES.invite_invalid,
      mismatchResponse.headers.get("X-Request-Id") ?? "",
    );

    const unverifiedFixture = await seed("accept-unverified", {
      authorVerified: false,
      includeAuthor: false,
    });
    const unverifiedOwner = await authFor(runtime(), unverifiedFixture.ownerId);
    const unverifiedAuthor = await authFor(runtime(), unverifiedFixture.authorId);
    const unverified = await createToken(unverifiedFixture, unverifiedOwner);
    const unverifiedResponse = await accept(
      unverifiedFixture.prefix,
      unverified.token,
      unverifiedAuthor,
      nextId(unverifiedFixture.prefix, "rid-unverified"),
    );
    await expectWriteError(
      unverifiedResponse,
      410,
      ERROR_CODES.invite_invalid,
      unverifiedResponse.headers.get("X-Request-Id") ?? "",
    );
  });
});
