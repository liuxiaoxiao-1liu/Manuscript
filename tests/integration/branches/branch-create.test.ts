/**
 * 创建分支写路由集成测试（01 §5.3/§8/§9-18、02 §3.1/§11、05 §3.3 P2）。
 *
 * 覆盖：OWNER/AUTHOR 成功且 owner_id=请求者、审稿人与仅 READER 拒绝、非成员、未登录、
 * 缺 CSRF、归档项目、非法 name、重名允许。
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { branches } from "@db/schema";
import { ERROR_CODES } from "@server/http";
import { closeServiceDatabase } from "@server/services";

import { POST as createBranchRoute } from "../../../app/api/projects/[slug]/branches/route";
import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  authFor,
  expectWriteError,
  expectWriteHeaders,
  installWriteRuntime,
  paramsOf,
  sortedKeys,
  writeRequest,
  type AuthHeaders,
} from "../write-routes/support";
import {
  acquireContentLock,
  cleanupBranchPrefix,
  postJson,
  seedBranchScenario,
  type BranchScenario,
} from "./support";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const BRANCH_KEYS = ["abandoned_mark", "branch_id", "name", "owner_id", "project_id"];
let requestCounter = 0;

function nextRequestId(label: string): string {
  requestCounter += 1;
  return `req-branch-${label}-${requestCounter}`;
}

interface BranchResponse {
  readonly response: Response;
  readonly requestId: string;
}

async function postBranch(
  slug: string,
  body: unknown,
  auth: AuthHeaders | undefined,
  label: string,
): Promise<BranchResponse> {
  const requestId = nextRequestId(label);
  const response = await createBranchRoute(
    writeRequest({
      method: "POST",
      path: `/api/projects/${slug}/branches`,
      requestId,
      ...(auth === undefined ? {} : { auth }),
      body,
    }),
    paramsOf({ slug }),
  );
  return { response, requestId };
}

suite("创建分支写路由", () => {
  const prefixes: string[] = [];
  let handle: DatabaseHandle | undefined;
  let context: ReturnType<typeof installWriteRuntime> | undefined;
  let auth:
    Record<"owner" | "author" | "reviewer" | "reader" | "outsider", AuthHeaders> | undefined;
  let active: BranchScenario | undefined;
  let archived: BranchScenario | undefined;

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

  function requireScenario(value: BranchScenario | undefined): BranchScenario {
    if (value === undefined) {
      throw new Error("分支测试造数未完成");
    }
    return value;
  }

  function requireAuth(): Record<
    "owner" | "author" | "reviewer" | "reader" | "outsider",
    AuthHeaders
  > {
    if (auth === undefined) {
      throw new Error("分支测试会话未装配");
    }
    return auth;
  }

  let releaseLock: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    if (!probe.available) {
      return;
    }
    handle = connectTestDatabase(probe.url);
    releaseLock = await acquireContentLock(handle);
    context = installWriteRuntime(handle.db);
    active = await seedBranchScenario(handle.db, "create");
    archived = await seedBranchScenario(handle.db, "create-archived", { archived: true });
    prefixes.push(active.prefix, archived.prefix);
    auth = {
      owner: await authFor(runtime(), active.ownerId),
      author: await authFor(runtime(), active.authorId),
      reviewer: await authFor(runtime(), active.reviewerId),
      reader: await authFor(runtime(), active.readerId),
      outsider: await authFor(runtime(), active.outsiderId),
    };
  });

  afterAll(async () => {
    if (handle !== undefined) {
      for (const prefix of prefixes) {
        await cleanupBranchPrefix(handle, prefix);
      }
      if (releaseLock !== undefined) {
        await releaseLock();
      }
      await handle.pool.end();
    }
    await closeServiceDatabase();
  });

  it("OWNER 创建成功：owner_id 等于请求者，abandoned_mark=false，行落库", async () => {
    const scenario = requireScenario(active);
    const { response, requestId } = await postBranch(
      scenario.slug,
      { name: "主编分支" },
      requireAuth().owner,
      "owner-ok",
    );
    expect(response.status).toBe(200);
    expectWriteHeaders(response, requestId);
    const body = (await response.json()) as Record<string, unknown>;
    expect(sortedKeys(body)).toEqual(BRANCH_KEYS);
    expect(body["project_id"]).toBe(scenario.projectId);
    expect(body["owner_id"]).toBe(scenario.ownerId);
    expect(body["name"]).toBe("主编分支");
    expect(body["abandoned_mark"]).toBe(false);

    const rows = await database()
      .db.select()
      .from(branches)
      .where(eq(branches.id, String(body["branch_id"])));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.projectId).toBe(scenario.projectId);
    expect(rows[0]?.ownerId).toBe(scenario.ownerId);
    expect(rows[0]?.abandonedMark).toBe(false);
  });

  it("AUTHOR 创建成功且成为分支所有者", async () => {
    const scenario = requireScenario(active);
    const { response } = await postBranch(
      scenario.slug,
      { name: "作者分支" },
      requireAuth().author,
      "author-ok",
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body["owner_id"]).toBe(scenario.authorId);
    expect(body["abandoned_mark"]).toBe(false);
  });

  it("同项目内分支名允许重名，各自生成不同 branch_id", async () => {
    const scenario = requireScenario(active);
    const first = await postBranch(
      scenario.slug,
      { name: "同名分支" },
      requireAuth().author,
      "dup-1",
    );
    const second = await postBranch(
      scenario.slug,
      { name: "同名分支" },
      requireAuth().author,
      "dup-2",
    );
    expect(first.response.status).toBe(200);
    expect(second.response.status).toBe(200);
    const firstBody = (await first.response.json()) as Record<string, unknown>;
    const secondBody = (await second.response.json()) as Record<string, unknown>;
    expect(firstBody["branch_id"]).not.toBe(secondBody["branch_id"]);
  });

  it("审稿人创建分支返回 403 forbidden", async () => {
    const scenario = requireScenario(active);
    const { response, requestId } = await postBranch(
      scenario.slug,
      { name: "审稿分支" },
      requireAuth().reviewer,
      "reviewer",
    );
    await expectWriteError(response, 403, ERROR_CODES.forbidden, requestId);
  });

  it("仅持 READER 行与非成员均返回 404 not_found", async () => {
    const scenario = requireScenario(active);
    for (const [label, authHeaders] of [
      ["reader", requireAuth().reader],
      ["outsider", requireAuth().outsider],
    ] as const) {
      const { response, requestId } = await postBranch(
        scenario.slug,
        { name: "越界分支" },
        authHeaders,
        label,
      );
      await expectWriteError(response, 404, ERROR_CODES.not_found, requestId);
    }
  });

  it("未登录返回 401 unauthenticated", async () => {
    const scenario = requireScenario(active);
    const { response, requestId } = await postBranch(
      scenario.slug,
      { name: "匿名分支" },
      undefined,
      "unauth",
    );
    await expectWriteError(response, 401, ERROR_CODES.unauthenticated, requestId);
  });

  it("已登录但缺少 CSRF 令牌返回 403 forbidden", async () => {
    const scenario = requireScenario(active);
    const requestId = nextRequestId("nocsrf");
    const response = await createBranchRoute(
      postJson({
        path: `/api/projects/${scenario.slug}/branches`,
        requestId,
        cookie: requireAuth().owner.cookie,
        body: { name: "无令牌分支" },
      }),
      paramsOf({ slug: scenario.slug }),
    );
    await expectWriteError(response, 403, ERROR_CODES.forbidden, requestId);
  });

  it("归档项目上创建分支返回 410 project_archived", async () => {
    const scenario = requireScenario(archived);
    const ownerAuth = await authFor(runtime(), scenario.ownerId);
    const { response, requestId } = await postBranch(
      scenario.slug,
      { name: "归档分支" },
      ownerAuth,
      "archived",
    );
    await expectWriteError(response, 410, ERROR_CODES.project_archived, requestId);
  });

  it("非法 name 与多余字段返回 400 invalid_request", async () => {
    const scenario = requireScenario(active);
    const cases: unknown[] = [
      {},
      { name: "" },
      { name: "长".repeat(129) },
      { name: "含\u0001控制符" },
      { name: "多余字段", extra: "x" },
    ];
    for (const body of cases) {
      const { response, requestId } = await postBranch(
        scenario.slug,
        body,
        requireAuth().owner,
        "bad",
      );
      await expectWriteError(response, 400, ERROR_CODES.invalid_request, requestId);
    }
    const rows = await database()
      .db.select()
      .from(branches)
      .where(and(eq(branches.projectId, scenario.projectId), eq(branches.name, "长".repeat(129))));
    expect(rows).toHaveLength(0);
  });

  it("不存在的 slug 返回 404 not_found", async () => {
    const scenario = requireScenario(active);
    const slug = `${scenario.prefix}-missing`;
    const { response, requestId } = await postBranch(
      slug,
      { name: "不存在" },
      requireAuth().owner,
      "missing-slug",
    );
    await expectWriteError(response, 404, ERROR_CODES.not_found, requestId);
  });
});
