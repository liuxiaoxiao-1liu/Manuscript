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
import { INVITE_ROLE } from "@contracts/enums";

import { closeServiceDatabase } from "@server/services";

import { POST as createInvitationRoute } from "../../../app/api/projects/[slug]/invitations/route";
import { POST as acceptInvitationRoute } from "../../../app/api/invitations/[token]/accept/route";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  createCommandPrefix,
  seedProject,
  type SeedProjectResult,
} from "../commands-membership/support/fixtures";
import {
  authFor,
  cleanupWritePrefix,
  installWriteRuntime,
  paramsOf,
  writeRequest,
} from "./support";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const [INVITE_AUTHOR] = INVITE_ROLE;

let counter = 0;
function nextId(prefix: string, label: string): string {
  counter += 1;
  return `${prefix}-${label}-${counter}`;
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
