import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { projects } from "@db/schema";

import { probeDatabase, reportSkip } from "../support/database";
import { connectAuthDatabase, createAuthPrefix } from "./support";

// 架构复核 B7：邀请角色只能是 AUTHOR / REVIEWER。这里验证约束落在库结构上，
// 而不是只靠应用层校验（02 §7、01 §8 invite_role_invalid）。
const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("邀请角色收窄与库级约束（02 §2、§7）", () => {
  const prefix = createAuthPrefix("invite-role");
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  const projectId = `${prefix}-project`;
  const inviteId = `${prefix}-invite`;

  function insertInvitation(id: string, role: string): Promise<unknown> {
    return database().pool.query(
      `insert into invitations
         (id, project_id, token_hash, invitee_identity_type, normalized_value, role, expires_at)
       values ($1, $2, $3, $4, $5, $6, now() + interval '7 days')`,
      [id, projectId, `${prefix}-token-${id}`, "email", `${prefix}@example.test`, role],
    );
  }

  beforeAll(async () => {
    handle = connectAuthDatabase(probe.available ? probe.url : "");
    await database().pool.query("delete from invitations where id like $1", [`${prefix}%`]);
    await database().pool.query("delete from projects where id like $1", [`${prefix}%`]);
    await database()
      .db.insert(projects)
      .values({
        id: projectId,
        slug: `${prefix}-slug`,
        name: "邀请角色测试项目",
        mainRevisionToken: `${prefix}-token-0`,
      });
  }, 30_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await handle.pool.query("delete from invitations where id like $1", [`${prefix}%`]);
      await handle.pool.query("delete from projects where id like $1", [`${prefix}%`]);
      await handle.pool.end();
    }
  }, 30_000);

  it("invite_role 枚举只有 AUTHOR / REVIEWER", async () => {
    const result = await database().pool.query<{ label: string }>(
      `select e.enumlabel as label
         from pg_enum e
         join pg_type t on t.oid = e.enumtypid
        where t.typname = 'invite_role'
        order by e.enumsortorder`,
    );

    expect(result.rows.map((row) => row.label)).toEqual(["AUTHOR", "REVIEWER"]);
  });

  it("授予 OWNER 被数据库拒绝（invalid input value for enum）", async () => {
    await expect(insertInvitation(`${inviteId}-owner`, "OWNER")).rejects.toMatchObject({
      code: "22P02",
    });

    const after = await database().pool.query("select 1 from invitations where id = $1", [
      `${inviteId}-owner`,
    ]);
    expect(after.rowCount).toBe(0);
  });

  it("AUTHOR 与 REVIEWER 可入库", async () => {
    await insertInvitation(`${inviteId}-author`, "AUTHOR");
    await insertInvitation(`${inviteId}-reviewer`, "REVIEWER");

    const rows = await database().pool.query<{ role: string }>(
      "select role from invitations where id like $1 order by id",
      [`${inviteId}-%`],
    );
    expect(rows.rows.map((row) => row.role)).toEqual(["AUTHOR", "REVIEWER"]);
  });

  it("sessions.token_hash 唯一：重复令牌摘要被拒绝", async () => {
    const shared = `${prefix}-shared-token-hash`;
    const userA = `${prefix}-session-user-a`;
    const userB = `${prefix}-session-user-b`;

    await database().pool.query(
      `insert into users (id, email_normalized, display_name, password_hash)
       values ($1, $2, $3, $4), ($5, $6, $7, $8)`,
      [
        userA,
        `${prefix}-session-a@example.test`,
        "a",
        "argon2id$test",
        userB,
        `${prefix}-session-b@example.test`,
        "b",
        "argon2id$test",
      ],
    );

    await database().pool.query(
      `insert into sessions (id, user_id, token_hash, csrf_token_hash, expires_at)
       values ($1, $2, $3, $4, now() + interval '1 day')`,
      [`${prefix}-session-a`, userA, shared, `${prefix}-csrf-a`],
    );

    await expect(
      database().pool.query(
        `insert into sessions (id, user_id, token_hash, csrf_token_hash, expires_at)
         values ($1, $2, $3, $4, now() + interval '1 day')`,
        [`${prefix}-session-b`, userB, shared, `${prefix}-csrf-b`],
      ),
    ).rejects.toMatchObject({ code: "23505" });

    await database().pool.query("delete from sessions where id like $1", [`${prefix}-session-%`]);
    await database().pool.query("delete from users where id like $1", [`${prefix}-session-user-%`]);
  });
});
