/**
 * 写路由集成：邀请创建 / 撤销 / 兑换、成员并集与仅主编权限（01 §5–§8、02 §4/§7/§11）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { INVITE_ROLE, MR_STATUS, PROJECT_ROLE } from "@contracts/enums";
import { closeServiceDatabase } from "@server/services";

import { ERROR_CODES } from "@server/http";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";

import { POST as createInvitationRoute } from "../../../app/api/projects/[slug]/invitations/route";
import { DELETE as revokeInvitationRoute } from "../../../app/api/projects/[slug]/invitations/[invitationId]/route";
import { DELETE as removeMemberRoute } from "../../../app/api/projects/[slug]/members/[userId]/route";
import { POST as transferOwnershipRoute } from "../../../app/api/projects/[slug]/ownership-transfer/route";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  atSeconds,
  createCommandPrefix,
  findInvitationRow,
  listActiveRolesForUser,
  seedBranch,
  seedCollaborator,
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
const [OWNER, , REVIEWER] = PROJECT_ROLE;

const STATUS_PENDING = MR_STATUS[0];

const CREATE_KEYS = [
  "expires_at",
  "identity_type",
  "invitation_id",
  "normalized_value",
  "project_id",
  "role",
  "token",
];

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

  it("仅主编可管理邀请 / 成员 / 交接：作者、审稿人、协作者 403，非成员 404", async () => {
    const fixture = await seed("owner-only", { includeOtherAuthor: true });
    const branchId = `${fixture.prefix}-branch`;
    const mrId = `${fixture.prefix}-mr`;
    await seedBranch(database().db, {
      id: branchId,
      projectId: fixture.projectId,
      ownerId: fixture.authorId,
    });
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId,
      status: STATUS_PENDING,
      createdAt: atSeconds(10),
    });
    await seedCollaborator(database().db, { mrId, userId: fixture.otherAuthorId });

    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const authorAuth = await authFor(runtime(), fixture.authorId);
    const reviewerAuth = await authFor(runtime(), fixture.reviewerId);
    const collaboratorAuth = await authFor(runtime(), fixture.otherAuthorId);
    const outsiderAuth = await authFor(runtime(), fixture.outsiderId);
    const invitation = await createToken(fixture, ownerAuth);

    const identities: readonly [string, AuthHeaders][] = [
      ["author", authorAuth],
      ["reviewer", reviewerAuth],
      ["collaborator", collaboratorAuth],
    ];

    for (const [label, auth] of identities) {
      const createRequestId = nextId(fixture.prefix, `rid-${label}-create`);
      const createResponse = await createInvitation(fixture, auth, {
        requestId: createRequestId,
      });
      await expectWriteError(createResponse, 403, ERROR_CODES.forbidden, createRequestId);

      const revokeRequestId = nextId(fixture.prefix, `rid-${label}-revoke`);
      const revokeResponse = await revokeInvitationRoute(
        writeRequest({
          method: "DELETE",
          path: `/api/projects/${fixture.slug}/invitations/${invitation.invitationId}`,
          requestId: revokeRequestId,
          auth,
          idempotencyKey: nextId(fixture.prefix, `op-${label}-revoke`),
        }),
        paramsOf({ slug: fixture.slug, invitationId: invitation.invitationId }),
      );
      await expectWriteError(revokeResponse, 403, ERROR_CODES.forbidden, revokeRequestId);

      const removeRequestId = nextId(fixture.prefix, `rid-${label}-remove`);
      const removeResponse = await removeMemberRoute(
        writeRequest({
          method: "DELETE",
          path: `/api/projects/${fixture.slug}/members/${fixture.reviewerId}`,
          requestId: removeRequestId,
          auth,
          idempotencyKey: nextId(fixture.prefix, `op-${label}-remove`),
        }),
        paramsOf({ slug: fixture.slug, userId: fixture.reviewerId }),
      );
      await expectWriteError(removeResponse, 403, ERROR_CODES.forbidden, removeRequestId);

      const transferRequestId = nextId(fixture.prefix, `rid-${label}-transfer`);
      const transferResponse = await transferOwnershipRoute(
        writeRequest({
          method: "POST",
          path: `/api/projects/${fixture.slug}/ownership-transfer`,
          requestId: transferRequestId,
          auth,
          body: { target_user_id: fixture.reviewerId },
          idempotencyKey: nextId(fixture.prefix, `op-${label}-transfer`),
        }),
        paramsOf({ slug: fixture.slug }),
      );
      await expectWriteError(transferResponse, 403, ERROR_CODES.forbidden, transferRequestId);
    }

    const outsiderRequestId = nextId(fixture.prefix, "rid-outsider-create");
    const outsiderResponse = await createInvitation(fixture, outsiderAuth, {
      requestId: outsiderRequestId,
    });
    await expectWriteError(outsiderResponse, 404, ERROR_CODES.not_found, outsiderRequestId);

    const ownerRoleRequestId = nextId(fixture.prefix, "rid-owner-owner-role");
    const ownerRoleResponse = await createInvitation(fixture, ownerAuth, {
      role: OWNER,
      requestId: ownerRoleRequestId,
    });
    await expectWriteError(
      ownerRoleResponse,
      400,
      ERROR_CODES.invite_role_invalid,
      ownerRoleRequestId,
    );

    // 权限失败不得改变数据：邀请仍有效、被移出成员仍在、OWNER 未变。
    const untouched = await findInvitationRow(database().db, invitation.invitationId);
    expect(untouched?.revokedAt).toBeNull();
    expect(untouched?.usedAt).toBeNull();
    expect(
      await listActiveRolesForUser(database().db, {
        projectId: fixture.projectId,
        userId: fixture.reviewerId,
      }),
    ).toEqual([REVIEWER]);
    expect(
      await listActiveRolesForUser(database().db, {
        projectId: fixture.projectId,
        userId: fixture.ownerId,
      }),
    ).toEqual([OWNER]);
  });
});
