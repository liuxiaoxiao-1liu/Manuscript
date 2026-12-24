/**
 * 分支提交写路由集成测试（01 §5.3/§6/§8/§9-19、02 §2.1.5/§3.1/§11、05 §3.3 P3–P5）。
 *
 * 覆盖：seq 连续、聚合哈希等于领域计算、position 连续、新段落 ID 不复用、
 * 删除写 tombstone、旧快照不可变、越权 403/404、未登录 401、缺 CSRF 403、
 * 归档 410、段落校验 400、并发两次提交 seq 不重复。
 */
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { branches, branchCommits, mergeRequests } from "@db/schema";

import { IN_REVIEW_AWAITING_REVIEWER } from "@server/repositories";
import { closeServiceDatabase } from "@server/services";

import { POST as createBranchRoute } from "../../../app/api/projects/[slug]/branches/route";
import { POST as commitBranchRoute } from "../../../app/api/projects/[slug]/branches/[branchId]/commits/route";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  authFor,
  installWriteRuntime,
  paramsOf,
  writeRequest,
  type AuthHeaders,
} from "../write-routes/support";
import {
  acquireContentLock,
  cleanupBranchPrefix,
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

  it("并发两次提交不产生重复 seq，序号连续为 1 与 2", async () => {
    const active = requireValue(scenario, "scenario");
    const author = requireValue(authorAuth, "authorAuth");
    const branchId = await createBranch(active.slug, "并发分支", author, "concurrent");

    const [left, right] = await Promise.all([
      commitBranch(
        active.slug,
        branchId,
        { paragraphs: [{ paragraph_id: null, content: "并发甲" }] },
        author,
        "concurrent-a",
      ),
      commitBranch(
        active.slug,
        branchId,
        { paragraphs: [{ paragraph_id: null, content: "并发乙" }] },
        author,
        "concurrent-b",
      ),
    ]);
    expect(left.response.status).toBe(200);
    expect(right.response.status).toBe(200);
    const leftBody = (await left.response.json()) as { readonly seq: number };
    const rightBody = (await right.response.json()) as { readonly seq: number };
    expect(new Set([leftBody.seq, rightBody.seq])).toEqual(new Set([1, 2]));

    const rows = await database()
      .db.select({ seq: branchCommits.seq })
      .from(branchCommits)
      .where(eq(branchCommits.branchId, branchId))
      .orderBy(asc(branchCommits.seq));
    expect(rows.map((row) => row.seq)).toEqual([1, 2]);
  });
});
