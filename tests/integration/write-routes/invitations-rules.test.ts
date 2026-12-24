/**
 * 写路由集成：邀请创建 / 撤销 / 兑换、成员并集与仅主编权限（01 §5–§8、02 §4/§7/§11）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { INVITE_ROLE, PROJECT_ROLE } from "@contracts/enums";
import { closeServiceDatabase } from "@server/services";

import { ERROR_CODES } from "@server/http";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { POST as acceptInvitationRoute } from "../../../app/api/invitations/[token]/accept/route";
import { POST as createInvitationRoute } from "../../../app/api/projects/[slug]/invitations/route";
import { DELETE as revokeInvitationRoute } from "../../../app/api/projects/[slug]/invitations/[invitationId]/route";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  countMemberRows,
  createCommandPrefix,
  listActiveRolesForUser,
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

const [INVITE_AUTHOR, INVITE_REVIEWER] = INVITE_ROLE;
const [OWNER] = PROJECT_ROLE;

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

  it("已是成员只做角色并集，不重复建成员关系", async () => {
    const fixture = await seed("accept-union");
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const authorAuth = await authFor(runtime(), fixture.authorId);

    const sameRole = await createToken(fixture, ownerAuth, { role: INVITE_AUTHOR });
    const sameResponse = await accept(
      fixture.prefix,
      sameRole.token,
      authorAuth,
      nextId(fixture.prefix, "rid-union-same"),
    );
    expect(sameResponse.status).toBe(200);
    const sameBody = (await sameResponse.json()) as Record<string, unknown>;
    expect(sameBody["was_already_member"]).toBe(true);
    expect(sameBody["role_added"]).toBe(false);
    expect(
      await countMemberRows(database().db, {
        projectId: fixture.projectId,
        userId: fixture.authorId,
      }),
    ).toBe(1);
    expect(
      await listActiveRolesForUser(database().db, {
        projectId: fixture.projectId,
        userId: fixture.authorId,
      }),
    ).toEqual([INVITE_AUTHOR]);

    const newRole = await createToken(fixture, ownerAuth, { role: INVITE_REVIEWER });
    const newResponse = await accept(
      fixture.prefix,
      newRole.token,
      authorAuth,
      nextId(fixture.prefix, "rid-union-new"),
    );
    expect(newResponse.status).toBe(200);
    const newBody = (await newResponse.json()) as Record<string, unknown>;
    expect(newBody["was_already_member"]).toBe(true);
    expect(newBody["role_added"]).toBe(true);
    expect(
      await countMemberRows(database().db, {
        projectId: fixture.projectId,
        userId: fixture.authorId,
      }),
    ).toBe(2);
    expect(
      await listActiveRolesForUser(database().db, {
        projectId: fixture.projectId,
        userId: fixture.authorId,
      }),
    ).toEqual([INVITE_AUTHOR, INVITE_REVIEWER]);
  });

  it("创建邀请 role=OWNER 返 400 invite_role_invalid", async () => {
    const fixture = await seed("invite-owner-role");
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const requestId = nextId(fixture.prefix, "rid-owner-role");
    const response = await createInvitation(fixture, ownerAuth, {
      role: OWNER,
      requestId,
    });
    await expectWriteError(response, 400, ERROR_CODES.invite_role_invalid, requestId);
  });

  it("撤销邀请：同幂等键重放 200、已失效返 410、不存在返 404", async () => {
    const fixture = await seed("revoke-behavior");
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const created = await createToken(fixture, ownerAuth);
    const opId = nextId(fixture.prefix, "op-revoke-replay");

    const firstRequestId = nextId(fixture.prefix, "rid-revoke-first");
    const first = await revokeInvitationRoute(
      writeRequest({
        method: "DELETE",
        path: `/api/projects/${fixture.slug}/invitations/${created.invitationId}`,
        requestId: firstRequestId,
        auth: ownerAuth,
        idempotencyKey: opId,
      }),
      paramsOf({ slug: fixture.slug, invitationId: created.invitationId }),
    );
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as Record<string, unknown>;
    expect(sortedKeys(firstBody)).toEqual(REVOKE_KEYS);
    expect(firstBody["revoked"]).toBe(true);
    expect(firstBody["replayed"]).toBe(false);

    const replayRequestId = nextId(fixture.prefix, "rid-revoke-second");
    const replay = await revokeInvitationRoute(
      writeRequest({
        method: "DELETE",
        path: `/api/projects/${fixture.slug}/invitations/${created.invitationId}`,
        requestId: replayRequestId,
        auth: ownerAuth,
        idempotencyKey: opId,
      }),
      paramsOf({ slug: fixture.slug, invitationId: created.invitationId }),
    );
    expectWriteHeaders(replay, replayRequestId);
    expect(replay.status).toBe(200);
    const replayBody = (await replay.json()) as Record<string, unknown>;
    expect(replayBody["replayed"]).toBe(true);
    expect(replayBody["revoked"]).toBe(false);

    const failedRequestId = nextId(fixture.prefix, "rid-revoke-failed");
    const failed = await revokeInvitationRoute(
      writeRequest({
        method: "DELETE",
        path: `/api/projects/${fixture.slug}/invitations/${created.invitationId}`,
        requestId: failedRequestId,
        auth: ownerAuth,
        idempotencyKey: nextId(fixture.prefix, "op-revoke-failed"),
      }),
      paramsOf({ slug: fixture.slug, invitationId: created.invitationId }),
    );
    await expectWriteError(failed, 410, ERROR_CODES.invite_invalid, failedRequestId);

    const missingRequestId = nextId(fixture.prefix, "rid-revoke-missing");
    const missing = await revokeInvitationRoute(
      writeRequest({
        method: "DELETE",
        path: `/api/projects/${fixture.slug}/invitations/missing`,
        requestId: missingRequestId,
        auth: ownerAuth,
        idempotencyKey: nextId(fixture.prefix, "op-revoke-missing"),
      }),
      paramsOf({ slug: fixture.slug, invitationId: `${fixture.prefix}-missing-invitation` }),
    );
    await expectWriteError(missing, 404, ERROR_CODES.not_found, missingRequestId);
  });
});
