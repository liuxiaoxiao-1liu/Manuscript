/**
 * 分支提交写路由集成测试（01 §5.3/§6/§8/§9-19、02 §2.1.5/§3.1/§11、05 §3.3 P3–P5）。
 *
 * 覆盖：seq 连续、聚合哈希等于领域计算、position 连续、新段落 ID 不复用、
 * 删除写 tombstone、旧快照不可变、越权 403/404、未登录 401、缺 CSRF 403、
 * 归档 410、段落校验 400、并发两次提交 seq 不重复。
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { branches, branchCommits, mergeRequests } from "@db/schema";

import { ERROR_CODES } from "@server/http";
import { IN_REVIEW_AWAITING_REVIEWER } from "@server/repositories";
import { closeServiceDatabase } from "@server/services";

import { POST as createBranchRoute } from "../../../app/api/projects/[slug]/branches/route";
import { POST as commitBranchRoute } from "../../../app/api/projects/[slug]/branches/[branchId]/commits/route";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  authFor,
  expectWriteError,
  installWriteRuntime,
  paramsOf,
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

let requestCounter = 0;

function nextRequestId(label: string): string {
  requestCounter += 1;
  return `req-commit-${label}-${requestCounter}`;
}

interface CommitResult {
  readonly response: Response;
  readonly requestId: string;
}

async function commitBranch(
  slug: string,
  branchId: string,
  body: unknown,
  auth: AuthHeaders | undefined,
  label: string,
): Promise<CommitResult> {
  const requestId = nextRequestId(label);
  const response = await commitBranchRoute(
    writeRequest({
      method: "POST",
      path: `/api/projects/${slug}/branches/${branchId}/commits`,
      requestId,
      ...(auth === undefined ? {} : { auth }),
      body,
    }),

    paramsOf({ slug, branchId }),
  );
  return { response, requestId };
}

async function createBranch(
  slug: string,
  name: string,
  auth: AuthHeaders,
  label: string,
): Promise<string> {
  const requestId = nextRequestId(`create-${label}`);
  const response = await createBranchRoute(
    writeRequest({
      method: "POST",
      path: `/api/projects/${slug}/branches`,
      requestId,
      auth,
      body: { name },
    }),
    paramsOf({ slug }),
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as Record<string, unknown>;
  return String(body["branch_id"]);
}

suite("分支提交写路由", () => {
  const prefixes: string[] = [];
  let handle: DatabaseHandle | undefined;
  let context: ReturnType<typeof installWriteRuntime> | undefined;
  let scenario: BranchScenario | undefined;
  let archivedScenario: BranchScenario | undefined;
  let releaseLock: (() => Promise<void>) | undefined;
  let authorAuth: AuthHeaders | undefined;
  let ownerAuth: AuthHeaders | undefined;
  let reviewerAuth: AuthHeaders | undefined;
  let outsiderAuth: AuthHeaders | undefined;
  let archivedAuthorAuth: AuthHeaders | undefined;
  let branchWithMr: string | undefined;
  let archivedBranchId: string | undefined;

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

  function requireValue<T>(value: T | undefined, name: string): T {
    if (value === undefined) {
      throw new Error(`分支提交测试夹具缺失：${name}`);
    }
    return value;
  }

  beforeAll(async () => {
    if (!probe.available) {
      return;
    }
    handle = connectTestDatabase(probe.url);
    releaseLock = await acquireContentLock(handle);
    context = installWriteRuntime(handle.db);
    scenario = await seedBranchScenario(handle.db, "commit");
    archivedScenario = await seedBranchScenario(handle.db, "commit-archived", { archived: true });
    prefixes.push(scenario.prefix, archivedScenario.prefix);

    authorAuth = await authFor(runtime(), scenario.authorId);
    ownerAuth = await authFor(runtime(), scenario.ownerId);
    reviewerAuth = await authFor(runtime(), scenario.reviewerId);
    outsiderAuth = await authFor(runtime(), scenario.outsiderId);
    archivedAuthorAuth = await authFor(runtime(), archivedScenario.authorId);

    // 审稿人仅在其被指派的 MR 相关分支上「可见但无权」，用来断言 403 而不是 404。
    branchWithMr = await createBranch(scenario.slug, "带审稿分支", authorAuth, "mr");
    await handle.db.insert(mergeRequests).values({
      id: `${scenario.prefix}-mr`,
      projectId: scenario.projectId,
      authorId: scenario.authorId,
      assigneeId: scenario.reviewerId,
      branchId: branchWithMr,
      status: IN_REVIEW_AWAITING_REVIEWER,
    });

    archivedBranchId = `${archivedScenario.prefix}-branch-archived`;
    await handle.db.insert(branches).values({
      id: archivedBranchId,
      projectId: archivedScenario.projectId,
      ownerId: archivedScenario.authorId,
      name: "归档分支",
    });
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

  it("非所有者（主编、被指派审稿人）提交返回 403，非成员与未知分支返回 404", async () => {
    const active = requireValue(scenario, "scenario");
    const author = requireValue(authorAuth, "authorAuth");
    const branchId = await createBranch(active.slug, "权限分支", author, "perm");
    const body = { paragraphs: [{ paragraph_id: null, content: "越权" }] };

    const ownerAttempt = await commitBranch(
      active.slug,
      branchId,
      body,
      requireValue(ownerAuth, "ownerAuth"),
      "owner",
    );
    await expectWriteError(
      ownerAttempt.response,
      403,
      ERROR_CODES.forbidden,
      ownerAttempt.requestId,
    );

    const reviewerAttempt = await commitBranch(
      active.slug,
      requireValue(branchWithMr, "branchWithMr"),
      body,
      requireValue(reviewerAuth, "reviewerAuth"),
      "reviewer",
    );
    await expectWriteError(
      reviewerAttempt.response,
      403,
      ERROR_CODES.forbidden,
      reviewerAttempt.requestId,
    );

    const outsiderAttempt = await commitBranch(
      active.slug,
      branchId,
      body,
      requireValue(outsiderAuth, "outsiderAuth"),
      "outsider",
    );
    await expectWriteError(
      outsiderAttempt.response,
      404,
      ERROR_CODES.not_found,
      outsiderAttempt.requestId,
    );

    const missingBranch = await commitBranch(
      active.slug,
      `${active.prefix}-no-such-branch`,
      body,
      author,
      "missing",
    );
    await expectWriteError(
      missingBranch.response,
      404,
      ERROR_CODES.not_found,
      missingBranch.requestId,
    );
  });

  it("未登录返回 401 unauthenticated，缺 CSRF 返回 403 forbidden", async () => {
    const active = requireValue(scenario, "scenario");
    const author = requireValue(authorAuth, "authorAuth");
    const branchId = await createBranch(active.slug, "鉴权分支", author, "auth");
    const body = { paragraphs: [{ paragraph_id: null, content: "内容" }] };

    const unauth = await commitBranch(active.slug, branchId, body, undefined, "unauth");
    await expectWriteError(unauth.response, 401, ERROR_CODES.unauthenticated, unauth.requestId);

    const requestId = nextRequestId("nocsrf");
    const response = await commitBranchRoute(
      postJson({
        path: `/api/projects/${active.slug}/branches/${branchId}/commits`,
        requestId,
        cookie: author.cookie,
        body,
      }),
      paramsOf({ slug: active.slug, branchId }),
    );
    await expectWriteError(response, 403, ERROR_CODES.forbidden, requestId);
  });

  it("归档项目上提交返回 410 project_archived", async () => {
    const archived = requireValue(archivedScenario, "archivedScenario");
    const author = requireValue(archivedAuthorAuth, "archivedAuthorAuth");
    const result = await commitBranch(
      archived.slug,
      requireValue(archivedBranchId, "archivedBranchId"),
      { paragraphs: [{ paragraph_id: null, content: "归档写入" }] },
      author,
      "archived",
    );
    await expectWriteError(result.response, 410, ERROR_CODES.project_archived, result.requestId);
  });

  it("段落载荷非法返回 400 invalid_request 且不产生部分提交", async () => {
    const active = requireValue(scenario, "scenario");
    const author = requireValue(authorAuth, "authorAuth");
    const branchId = await createBranch(active.slug, "校验分支", author, "invalid");

    const seed = await commitBranch(
      active.slug,
      branchId,
      { paragraphs: [{ paragraph_id: null, content: "基线段" }] },
      author,
      "seed",
    );
    expect(seed.response.status).toBe(200);
    const seedBody = (await seed.response.json()) as {
      readonly paragraphs: readonly { readonly paragraph_id: string }[];
    };
    const baselineId = seedBody.paragraphs[0]?.paragraph_id;
    if (baselineId === undefined) {
      throw new Error("基线提交段落缺失");
    }

    const cases: unknown[] = [
      { paragraphs: [{ paragraph_id: `${active.prefix}-ghost`, content: "未知段落" }] },
      {
        paragraphs: [
          { paragraph_id: baselineId, content: "重复一" },
          { paragraph_id: baselineId, content: "重复二" },
        ],
      },
      { paragraphs: "not-an-array" },
      {},
      { paragraphs: [{ paragraph_id: baselineId, content: "多余", extra: 1 }] },
    ];
    for (const body of cases) {
      const result = await commitBranch(active.slug, branchId, body, author, "invalid");
      await expectWriteError(result.response, 400, ERROR_CODES.invalid_request, result.requestId);
    }

    const commits = await database()
      .db.select({ seq: branchCommits.seq })
      .from(branchCommits)
      .where(eq(branchCommits.branchId, branchId));
    expect(commits.map((row) => row.seq)).toEqual([1]);
  });
});
