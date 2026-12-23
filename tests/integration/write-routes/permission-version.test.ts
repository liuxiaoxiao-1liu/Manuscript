/**
 * permission_version 端到端集成测试（01 §7、02 §3.1/§4/§11.1/§12、03 §6、05 §3 #5）。
 *
 * 覆盖创建项目、邀请兑换、移出、交接、退出与归档链路：响应携带操作者最新版本，
 * 被影响用户落库值递增，变更后第一个读请求按新角色裁剪。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import type { DatabaseHandle } from "@db/client";
import { users } from "@db/schema";
import { INVITE_ROLE, PROJECT_ROLE } from "@contracts/enums";
import { ERROR_CODES } from "@server/http";
import { closeServiceDatabase } from "@server/services";

import { POST as createProjectRoute } from "../../../app/api/projects/route";
import { POST as createInvitationRoute } from "../../../app/api/projects/[slug]/invitations/route";
import { POST as acceptInvitationRoute } from "../../../app/api/invitations/[token]/accept/route";
import { DELETE as removeMemberRoute } from "../../../app/api/projects/[slug]/members/[userId]/route";
import { POST as transferOwnershipRoute } from "../../../app/api/projects/[slug]/ownership-transfer/route";
import { POST as leaveProjectRoute } from "../../../app/api/projects/[slug]/leave/route";
import { GET as getProjectRoute } from "../../../app/api/projects/[slug]/route";
import { GET as getMembersRoute } from "../../../app/api/projects/[slug]/members/route";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  createCommandPrefix,
  seedProject,
  seedUser,
  type SeedProjectResult,
} from "../commands-membership/support/fixtures";
import {
  authFor,
  cleanupWritePrefix,
  expectWriteError,
  expectWriteHeaders,
  installWriteRuntime,
  paramsOf,
  writeRequest,
  type AuthHeaders,
} from "./support";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const [OWNER_ROLE, AUTHOR_ROLE] = PROJECT_ROLE;
const [INVITE_AUTHOR] = INVITE_ROLE;

let counter = 0;
function nextId(prefix: string, label: string): string {
  counter += 1;
  return `${prefix}-${label}-${counter}`;
}

function getRequest(path: string, requestId: string, cookie: string): Request {
  return new Request(`http://localhost${path}`, {
    method: "GET",
    headers: { "X-Request-Id": requestId, Cookie: cookie },
  });
}

suite("permission_version 端到端", () => {
  const prefixes: string[] = [];
  const slugPrefixes: string[] = [];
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

  async function readVersion(userId: string): Promise<number> {
    const rows = await database()
      .db.select({ permissionVersion: users.permissionVersion })
      .from(users)
      .where(eq(users.id, userId));
    const value = rows[0]?.permissionVersion;
    if (value === undefined) {
      throw new Error(`未找到用户 ${userId}`);
    }
    return value;
  }

  async function readOverview(slug: string, auth: AuthHeaders): Promise<Record<string, unknown>> {
    const response = await getProjectRoute(
      getRequest(
        `/api/projects/${encodeURIComponent(slug)}`,
        nextId(slug, "rid-overview"),
        auth.cookie,
      ),
      paramsOf({ slug }),
    );
    expect(response.status).toBe(200);
    return (await response.json()) as Record<string, unknown>;
  }

  async function cleanupSlugPrefix(slugPrefix: string): Promise<void> {
    const pattern = `${slugPrefix}%`;
    const projectIds = `select id from "public"."projects" where slug like $1`;
    await database().pool.query(
      `delete from "public"."notifications" where project_id in (${projectIds})`,
      [pattern],
    );
    await database().pool.query(
      `delete from "public"."invitations" where project_id in (${projectIds})`,
      [pattern],
    );
    await database().pool.query(
      `delete from "public"."member_removal_events" where project_id in (${projectIds})`,
      [pattern],
    );
    await database().pool.query(
      `delete from "public"."project_members" where project_id in (${projectIds})`,
      [pattern],
    );
    await database().pool.query(`delete from "public"."notification_outbox" where op_id like $1`, [
      pattern,
    ]);
    await database().pool.query(`delete from "public"."projects" where slug like $1`, [pattern]);
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    context = installWriteRuntime(handle.db);
  }, 30_000);

  afterAll(async () => {
    if (handle !== undefined) {
      for (const slugPrefix of slugPrefixes) {
        await cleanupSlugPrefix(slugPrefix);
      }
      for (const prefix of prefixes) {
        await cleanupWritePrefix(handle.db, prefix);
      }
      await handle.pool.end();
    }
    await closeServiceDatabase();
  }, 60_000);

  it("创建项目 → 接受邀请 → 移出成员：响应与落库严格递增，首个读请求按新角色裁剪", async () => {
    const prefix = createCommandPrefix("perm-flow");
    prefixes.push(prefix);
    slugPrefixes.push(prefix);
    const ownerId = `${prefix}-owner`;
    const authorId = `${prefix}-author`;
    await seedUser(database().db, ownerId);
    await seedUser(database().db, authorId);
    const ownerAuth = await authFor(runtime(), ownerId);
    const authorAuth = await authFor(runtime(), authorId);
    const slug = prefix;
    expect(await readVersion(ownerId)).toBe(1);
    expect(await readVersion(authorId)).toBe(1);

    const createRequestId = nextId(prefix, "rid-create-project");
    const created = await createProjectRoute(
      writeRequest({
        method: "POST",
        path: "/api/projects",
        requestId: createRequestId,
        auth: ownerAuth,
        body: { slug, name: "权限版本链路" },
      }),
    );
    expectWriteHeaders(created, createRequestId);
    expect(created.status).toBe(200);
    const createdBody = (await created.json()) as Record<string, unknown>;
    expect(createdBody["permission_version"]).toBe(2);
    expect(await readVersion(ownerId)).toBe(2);
    // 01 §3 单人特例：唯一成员按 OWNER + AUTHOR 求值。
    expect((await readOverview(slug, ownerAuth))["viewer_roles"]).toEqual([
      OWNER_ROLE,
      AUTHOR_ROLE,
    ]);

    expect((await readOverview(slug, authorAuth))["viewer_roles"]).toEqual([]);

    const inviteRequestId = nextId(prefix, "rid-create-invite");
    const invited = await createInvitationRoute(
      writeRequest({
        method: "POST",
        path: `/api/projects/${encodeURIComponent(slug)}/invitations`,
        requestId: inviteRequestId,
        auth: ownerAuth,
        body: {
          role: INVITE_AUTHOR,
          identity_type: "email",
          normalized_value: `${authorId}@example.test`,
          expires_in_hours: 24,
        },
        idempotencyKey: nextId(prefix, "op-invite"),
      }),
      paramsOf({ slug }),
    );
    expectWriteHeaders(invited, inviteRequestId);
    expect(invited.status).toBe(200);
    const invitation = (await invited.json()) as { token: string };

    const acceptRequestId = nextId(prefix, "rid-accept");
    const accepted = await acceptInvitationRoute(
      writeRequest({
        method: "POST",
        path: `/api/invitations/${encodeURIComponent(invitation.token)}/accept`,
        requestId: acceptRequestId,
        auth: authorAuth,
        idempotencyKey: nextId(prefix, "op-accept"),
      }),
      paramsOf({ token: invitation.token }),
    );
    expectWriteHeaders(accepted, acceptRequestId);
    expect(accepted.status).toBe(200);
    const acceptedBody = (await accepted.json()) as Record<string, unknown>;
    expect(acceptedBody["permission_version"]).toBe(2);
    expect(await readVersion(authorId)).toBe(2);
    expect((await readOverview(slug, authorAuth))["viewer_roles"]).toEqual([INVITE_AUTHOR]);

    const removeRequestId = nextId(prefix, "rid-remove");
    const removed = await removeMemberRoute(
      writeRequest({
        method: "DELETE",
        path: `/api/projects/${encodeURIComponent(slug)}/members/${authorId}`,
        requestId: removeRequestId,
        auth: ownerAuth,
        idempotencyKey: nextId(prefix, "op-remove"),
      }),
      paramsOf({ slug, userId: authorId }),
    );
    expectWriteHeaders(removed, removeRequestId);
    expect(removed.status).toBe(200);
    const removedBody = (await removed.json()) as Record<string, unknown>;
    expect(removedBody["permission_version"]).toBe(2);
    expect(await readVersion(ownerId)).toBe(2);
    expect(await readVersion(authorId)).toBe(3);
    expect((await readOverview(slug, authorAuth))["viewer_roles"]).toEqual([]);

    const readRequestId = nextId(prefix, "rid-members");
    const members = await getMembersRoute(
      getRequest(
        `/api/projects/${encodeURIComponent(slug)}/members`,
        readRequestId,
        authorAuth.cookie,
      ),
      paramsOf({ slug }),
    );
    await expectWriteError(members, 404, ERROR_CODES.not_found, readRequestId);

    const authorProject = await createProjectRoute(
      writeRequest({
        method: "POST",
        path: "/api/projects",
        requestId: nextId(prefix, "rid-create-project-author"),
        auth: authorAuth,
        body: { slug: `${prefix}-b`, name: "作者新项目" },
      }),
    );
    expect(authorProject.status).toBe(200);
    const authorProjectBody = (await authorProject.json()) as Record<string, unknown>;
    expect(authorProjectBody["permission_version"]).toBe(4);
    expect(await readVersion(authorId)).toBe(4);
  });

  it("交接：新旧主编各自递增，旧主编首个读请求失去 OWNER，新主编获得 OWNER；重放不再递增", async () => {
    const prefix = createCommandPrefix("perm-transfer");
    prefixes.push(prefix);
    const fixture = await seedProject(database().db, prefix);
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const authorAuth = await authFor(runtime(), fixture.authorId);

    const opId = nextId(prefix, "op-transfer");
    const requestId = nextId(prefix, "rid-transfer");
    const response = await transferOwnershipRoute(
      writeRequest({
        method: "POST",
        path: `/api/projects/${encodeURIComponent(fixture.slug)}/ownership-transfer`,
        requestId,
        auth: ownerAuth,
        body: { target_user_id: fixture.authorId },
        idempotencyKey: opId,
      }),
      paramsOf({ slug: fixture.slug }),
    );
    expectWriteHeaders(response, requestId);
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body["permission_version"]).toBe(2);
    expect(await readVersion(fixture.ownerId)).toBe(2);
    expect(await readVersion(fixture.authorId)).toBe(2);
    expect((await readOverview(fixture.slug, ownerAuth))["viewer_roles"]).toEqual([]);
    expect((await readOverview(fixture.slug, authorAuth))["viewer_roles"]).toEqual([
      OWNER_ROLE,
      AUTHOR_ROLE,
    ]);

    const replay = await transferOwnershipRoute(
      writeRequest({
        method: "POST",
        path: `/api/projects/${encodeURIComponent(fixture.slug)}/ownership-transfer`,
        requestId: nextId(prefix, "rid-transfer-replay"),
        auth: ownerAuth,
        body: { target_user_id: fixture.authorId },
        idempotencyKey: opId,
      }),
      paramsOf({ slug: fixture.slug }),
    );
    expect(replay.status).toBe(200);
    const replayBody = (await replay.json()) as Record<string, unknown>;
    expect(replayBody["replayed"]).toBe(true);
    expect(replayBody["permission_version"]).toBe(2);
    expect(await readVersion(fixture.ownerId)).toBe(2);
    expect(await readVersion(fixture.authorId)).toBe(2);
  });

  it("退出与最后一人归档：退出者递增，首个读请求看到归档只读与空角色", async () => {
    const prefix = createCommandPrefix("perm-leave");
    prefixes.push(prefix);
    const fixture = await seedProject(database().db, prefix, {
      includeAuthor: false,
      includeReviewer: false,
    });
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    expect(await readVersion(fixture.ownerId)).toBe(1);

    const requestId = nextId(prefix, "rid-leave");
    const response = await leaveProjectRoute(
      writeRequest({
        method: "POST",
        path: `/api/projects/${encodeURIComponent(fixture.slug)}/leave`,
        requestId,
        auth: ownerAuth,
        idempotencyKey: nextId(prefix, "op-leave"),
      }),
      paramsOf({ slug: fixture.slug }),
    );
    expectWriteHeaders(response, requestId);
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body["permission_version"]).toBe(2);
    expect(await readVersion(fixture.ownerId)).toBe(2);

    const overview = await readOverview(fixture.slug, ownerAuth);
    expect(overview["archived"]).toBe(true);
    expect(overview["viewer_roles"]).toEqual([]);
  });

  it("已是该角色成员再次兑换邀请：无实际权限变化，版本不递增但仍返回当前值", async () => {
    const prefix = createCommandPrefix("perm-nochange");
    prefixes.push(prefix);
    const fixture: SeedProjectResult = await seedProject(database().db, prefix);
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const authorAuth = await authFor(runtime(), fixture.authorId);
    const slug = fixture.slug;

    const invited = await createInvitationRoute(
      writeRequest({
        method: "POST",
        path: `/api/projects/${encodeURIComponent(slug)}/invitations`,
        requestId: nextId(prefix, "rid-invite"),
        auth: ownerAuth,
        body: {
          role: INVITE_AUTHOR,
          identity_type: "email",
          normalized_value: `${fixture.authorId}@example.test`,
          expires_in_hours: 24,
        },
        idempotencyKey: nextId(prefix, "op-invite"),
      }),
      paramsOf({ slug }),
    );
    expect(invited.status).toBe(200);
    const invitation = (await invited.json()) as { token: string };

    const accepted = await acceptInvitationRoute(
      writeRequest({
        method: "POST",
        path: `/api/invitations/${encodeURIComponent(invitation.token)}/accept`,
        requestId: nextId(prefix, "rid-accept"),
        auth: authorAuth,
        idempotencyKey: nextId(prefix, "op-accept"),
      }),
      paramsOf({ token: invitation.token }),
    );
    expect(accepted.status).toBe(200);
    const body = (await accepted.json()) as Record<string, unknown>;
    expect(body["role_added"]).toBe(false);
    expect(body["permission_version"]).toBe(1);
    expect(await readVersion(fixture.authorId)).toBe(1);
  });
});
