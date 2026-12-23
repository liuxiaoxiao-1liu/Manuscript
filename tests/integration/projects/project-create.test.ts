/**
 * 项目创建写路由集成测试（01 §5.3/§8/§9-17、02 §3.1/§11、05 §3.3 P1）。
 *
 * 真实库、唯一前缀造数与清理；覆盖成功口径、slug 冲突、非法输入、未登录与缺 CSRF。
 */
import { randomUUID } from "node:crypto";

import { and, eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { projectMembers, projects, users } from "@db/schema";
import { ERROR_CODES } from "@server/http";
import { OWNER_ROLE } from "@server/repositories";
import { closeServiceDatabase } from "@server/services";

import { POST as createProjectRoute } from "../../../app/api/projects/route";
import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  authFor,
  expectWriteError,
  expectWriteHeaders,
  installWriteRuntime,
  sortedKeys,
  writeRequest,
  type AuthHeaders,
} from "../write-routes/support";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const BASE_TIME = new Date("2026-01-01T00:00:00.000Z");
const RESULT_KEYS = [
  "intro",
  "main_revision_seq",
  "main_revision_token",
  "name",
  "permission_version",
  "project_id",
  "role",
  "slug",
];

const createPrefix = (label: string): string => `it-proj-${label}-${randomUUID()}`;
let requestCounter = 0;

function nextRequestId(label: string): string {
  requestCounter += 1;
  return `req-proj-${label}-${requestCounter}`;
}

async function seedActor(db: DatabaseHandle["db"], prefix: string): Promise<string> {
  const userId = `${prefix}-user`;
  await db.insert(users).values({
    id: userId,
    emailNormalized: `${userId}@example.test`,
    passwordHash: "argon2id$test",
    displayName: userId,
    emailVerifiedAt: BASE_TIME,
  });
  return userId;
}

interface PostProjectResult {
  readonly response: Response;
  readonly requestId: string;
}

async function postProject(
  body: unknown,
  auth: AuthHeaders | undefined,
  label: string,
): Promise<PostProjectResult> {
  const requestId = nextRequestId(label);
  const response = await createProjectRoute(
    writeRequest({
      method: "POST",
      path: "/api/projects",
      requestId,
      ...(auth === undefined ? {} : { auth }),
      body,
    }),
  );
  return { response, requestId };
}

suite("创建项目写路由", () => {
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

  async function seedActorWithAuth(label: string): Promise<{
    readonly prefix: string;
    readonly userId: string;
    readonly auth: AuthHeaders;
  }> {
    const prefix = createPrefix(label);
    prefixes.push(prefix);
    const userId = await seedActor(database().db, prefix);
    const auth = await authFor(runtime(), userId);
    return { prefix, userId, auth };
  }

  beforeAll(async () => {
    if (!probe.available) {
      return;
    }
    handle = connectTestDatabase(probe.url);
    context = installWriteRuntime(handle.db);
  });

  afterAll(async () => {
    if (handle !== undefined) {
      for (const prefix of prefixes) {
        const slugPattern = `${prefix}%`;
        const userPattern = `${prefix}-user%`;
        await handle.pool.query(
          `delete from "public"."member_removal_events"
            where project_id in (select id from "public"."projects" where slug like $1)`,
          [slugPattern],
        );
        await handle.pool.query(
          `delete from "public"."project_members"
            where project_id in (select id from "public"."projects" where slug like $1)`,
          [slugPattern],
        );
        await handle.pool.query(`delete from "public"."projects" where slug like $1`, [
          slugPattern,
        ]);
        await handle.pool.query(`delete from "public"."sessions" where user_id like $1`, [
          userPattern,
        ]);
        await handle.pool.query(`delete from "public"."users" where id like $1`, [userPattern]);
      }
      await handle.pool.end();
    }
    await closeServiceDatabase();
  });

  it("成功创建：写 OWNER 有效成员行、seq=0 与非空 token，响应键集与文档一致", async () => {
    const actor = await seedActorWithAuth("ok");
    const slug = `${actor.prefix}-slug`;
    const { response, requestId } = await postProject(
      { slug, name: "项目一", intro: "简介" },
      actor.auth,
      "ok",
    );
    expect(response.status).toBe(200);
    expectWriteHeaders(response, requestId);
    const body = (await response.json()) as Record<string, unknown>;
    expect(sortedKeys(body)).toEqual(RESULT_KEYS);
    expect(body["slug"]).toBe(slug);
    expect(body["name"]).toBe("项目一");
    expect(body["intro"]).toBe("简介");
    expect(body["role"]).toBe(OWNER_ROLE);
    expect(body["main_revision_seq"]).toBe(0);
    expect(typeof body["main_revision_token"]).toBe("string");
    expect(String(body["main_revision_token"]).length).toBeGreaterThan(0);
    expect(body["permission_version"]).toBe(2);
    const projectId = String(body["project_id"]);

    const projectRows = await database()
      .db.select()
      .from(projects)
      .where(eq(projects.id, projectId));
    expect(projectRows).toHaveLength(1);
    expect(projectRows[0]?.slug).toBe(slug);
    expect(projectRows[0]?.intro).toBe("简介");
    expect(projectRows[0]?.mainRevisionSeq).toBe(0);
    expect(projectRows[0]?.mainRevisionToken).toBe(body["main_revision_token"]);
    expect(projectRows[0]?.archivedAt).toBeNull();

    const memberRows = await database()
      .db.select()
      .from(projectMembers)
      .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, actor.userId)));
    expect(memberRows).toHaveLength(1);
    expect(memberRows[0]?.role).toBe(OWNER_ROLE);
    expect(memberRows[0]?.removedAt).toBeNull();

    const userRows = await database().db.select().from(users).where(eq(users.id, actor.userId));
    expect(userRows[0]?.permissionVersion).toBe(2);
  });

  it("省略 intro 时落库 null", async () => {
    const actor = await seedActorWithAuth("nointro");
    const slug = `${actor.prefix}-slug`;
    const { response } = await postProject({ slug, name: "项目二" }, actor.auth, "nointro");
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body["intro"]).toBeNull();
  });

  it("slug 冲突返回 400 invalid_request，且不覆盖既有项目", async () => {
    const actor = await seedActorWithAuth("dup");
    const slug = `${actor.prefix}-slug`;
    const first = await postProject({ slug, name: "首个" }, actor.auth, "dup-first");
    expect(first.response.status).toBe(200);
    const second = await postProject({ slug, name: "第二个" }, actor.auth, "dup-second");
    await expectWriteError(second.response, 400, ERROR_CODES.invalid_request, second.requestId);

    const rows = await database().db.select().from(projects).where(like(projects.slug, slug));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.name).toBe("首个");
  });

  it("非法 slug / name / intro 与多余字段均返回 400 invalid_request", async () => {
    const actor = await seedActorWithAuth("bad");
    const cases: unknown[] = [
      { slug: "Bad-Slug", name: "名" },
      { slug: "-leading", name: "名" },
      { slug: "trailing-", name: "名" },
      { slug: "has_underscore", name: "名" },
      { slug: "", name: "名" },
      { slug: "a".repeat(65), name: "名" },
      { slug: `${actor.prefix}-slug`, name: "" },
      { slug: `${actor.prefix}-slug`, name: "   " },
      { slug: `${actor.prefix}-slug`, name: "名".repeat(129) },
      { slug: `${actor.prefix}-slug`, name: "名", intro: "简".repeat(513) },
      { slug: `${actor.prefix}-slug`, name: "名", extra: "多余" },
      { name: "名" },
    ];
    for (const body of cases) {
      const result = await postProject(body, actor.auth, "bad");
      await expectWriteError(result.response, 400, ERROR_CODES.invalid_request, result.requestId);
    }
    const rows = await database()
      .db.select()
      .from(projects)
      .where(like(projects.slug, `${actor.prefix}%`));
    expect(rows).toHaveLength(0);
  });

  it("未登录返回 401 unauthenticated", async () => {
    const actor = await seedActorWithAuth("unauth");
    const { response, requestId } = await postProject(
      { slug: `${actor.prefix}-slug`, name: "名" },
      undefined,
      "unauth",
    );
    await expectWriteError(response, 401, ERROR_CODES.unauthenticated, requestId);
  });

  it("已登录但缺少 CSRF 令牌返回 403 forbidden", async () => {
    const actor = await seedActorWithAuth("nocsrf");
    const requestId = nextRequestId("nocsrf");
    const response = await createProjectRoute(
      writeRequest({
        method: "POST",
        path: "/api/projects",
        requestId,
        auth: { cookie: actor.auth.cookie, csrfToken: "" },
        body: { slug: `${actor.prefix}-slug`, name: "名" },
      }),
    );
    await expectWriteError(response, 403, ERROR_CODES.forbidden, requestId);
  });
});
