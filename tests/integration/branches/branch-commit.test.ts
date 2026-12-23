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
import { branches, branchCommits, paragraphs, mergeRequests } from "@db/schema";
import {
  EMPTY_CONTENT_HASH,
  aggregateContentHash,
  buildBranchSnapshot,
  computeContentHash,
} from "@server/domain/content-snapshot";
import { ERROR_CODES } from "@server/http";
import {
  BRANCH_COMMIT_SOURCE,
  IN_REVIEW_AWAITING_REVIEWER,
  listBySource,
} from "@server/repositories";
import { closeServiceDatabase } from "@server/services";

import { POST as createBranchRoute } from "../../../app/api/projects/[slug]/branches/route";
import { POST as commitBranchRoute } from "../../../app/api/projects/[slug]/branches/[branchId]/commits/route";
import { activeEntry, tombstoneEntry } from "../content/support";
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

const COMMIT_KEYS = ["branch_id", "commit_id", "content_hash", "paragraphs", "seq"];
const PARAGRAPH_KEYS = ["content", "paragraph_id", "position"];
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

const projectRowsOf = (
  rows: readonly {
    readonly paragraphId: string;
    readonly position: number;
    readonly content: string;
    readonly contentHash: string;
    readonly isTombstone: boolean;
  }[],
) =>
  rows.map((row) => ({
    paragraphId: row.paragraphId,
    position: row.position,
    content: row.content,
    contentHash: row.contentHash,
    isTombstone: row.isTombstone,
  }));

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

  it("所有者两次提交：seq 连续、聚合哈希等于领域计算、position 连续、新 ID 不复用、删除生成 tombstone", async () => {
    const active = requireValue(scenario, "scenario");
    const author = requireValue(authorAuth, "authorAuth");
    const branchId = await createBranch(active.slug, "提交流", author, "main");

    // 提交 1：全为新段落。
    const first = await commitBranch(
      active.slug,
      branchId,
      {
        paragraphs: [
          { paragraph_id: null, content: "第一段" },
          { paragraph_id: null, content: "第二段" },
        ],
      },
      author,
      "c1",
    );
    expect(first.response.status).toBe(200);
    expectWriteHeaders(first.response, first.requestId);
    const firstBody = (await first.response.json()) as {
      readonly branch_id: string;
      readonly commit_id: string;
      readonly content_hash: string;
      readonly seq: number;
      readonly paragraphs: readonly {
        readonly paragraph_id: string;
        readonly position: number;
        readonly content: string;
      }[];
    };
    expect(sortedKeys(firstBody as unknown as Record<string, unknown>)).toEqual(COMMIT_KEYS);
    expect(firstBody.branch_id).toBe(branchId);
    expect(firstBody.seq).toBe(1);
    expect(firstBody.paragraphs.map((p) => p.position)).toEqual([0, 1]);
    expect(firstBody.paragraphs.map((p) => p.content)).toEqual(["第一段", "第二段"]);
    for (const paragraph of firstBody.paragraphs) {
      expect(sortedKeys(paragraph as unknown as Record<string, unknown>)).toEqual(PARAGRAPH_KEYS);
    }
    const [p0, p1] = firstBody.paragraphs.map((p) => p.paragraph_id);
    if (p0 === undefined || p1 === undefined) {
      throw new Error("提交 1 段落投影不完整");
    }
    expect(p0).not.toBe(p1);
    const expectedFirstHash = aggregateContentHash(
      buildBranchSnapshot([activeEntry(p0, 0, "第一段"), activeEntry(p1, 1, "第二段")]),
    );
    expect(firstBody.content_hash).toBe(expectedFirstHash);

    const firstRows = projectRowsOf(
      await listBySource(database().db, {
        projectId: active.projectId,
        sourceType: BRANCH_COMMIT_SOURCE,
        sourceId: firstBody.commit_id,
      }),
    );
    expect(firstRows.map((row) => row.position)).toEqual([0, 1]);
    expect(firstRows.map((row) => row.isTombstone)).toEqual([false, false]);
    expect(firstRows.map((row) => row.contentHash)).toEqual([
      computeContentHash("第一段"),
      computeContentHash("第二段"),
    ]);
    expect(JSON.stringify(firstBody)).not.toContain("is_tombstone");

    const paragraphIdsAfterFirst = (
      await database()
        .db.select({ id: paragraphs.id })
        .from(paragraphs)
        .where(eq(paragraphs.projectId, active.projectId))
    ).map((row) => row.id);
    expect(new Set(paragraphIdsAfterFirst)).toEqual(new Set([p0, p1]));

    // 提交 2：保留并修改 p0，新增一段，省略 p1（视为删除，写 tombstone）。
    const second = await commitBranch(
      active.slug,
      branchId,
      {
        paragraphs: [
          { paragraph_id: p0, content: "第一段改" },
          { paragraph_id: null, content: "第三段" },
        ],
      },
      author,
      "c2",
    );
    expect(second.response.status).toBe(200);
    const secondBody = (await second.response.json()) as {
      readonly commit_id: string;
      readonly content_hash: string;
      readonly seq: number;
      readonly paragraphs: readonly {
        readonly paragraph_id: string;
        readonly position: number;
        readonly content: string;
      }[];
    };
    expect(secondBody.seq).toBe(2);
    expect(secondBody.paragraphs.map((p) => p.position)).toEqual([0, 1]);
    expect(secondBody.paragraphs.map((p) => p.content)).toEqual(["第一段改", "第三段"]);
    const [kept, added] = secondBody.paragraphs.map((p) => p.paragraph_id);
    if (kept === undefined || added === undefined) {
      throw new Error("提交 2 段落投影不完整");
    }
    expect(kept).toBe(p0);
    expect(added).not.toBe(p0);
    expect(added).not.toBe(p1);

    const secondRows = projectRowsOf(
      await listBySource(database().db, {
        projectId: active.projectId,
        sourceType: BRANCH_COMMIT_SOURCE,
        sourceId: secondBody.commit_id,
      }),
    );
    expect(secondRows.map((row) => row.position)).toEqual([0, 1, 2]);
    expect(secondRows.map((row) => row.paragraphId)).toEqual([p0, added, p1]);
    expect(secondRows.map((row) => row.isTombstone)).toEqual([false, false, true]);
    expect(secondRows[2]).toMatchObject({
      content: "",
      contentHash: EMPTY_CONTENT_HASH,
    });
    const expectedSecondHash = aggregateContentHash(
      buildBranchSnapshot([
        activeEntry(p0, 0, "第一段改"),
        activeEntry(added, 1, "第三段"),
        tombstoneEntry(p1, 2),
      ]),
    );
    expect(secondBody.content_hash).toBe(expectedSecondHash);

    // 旧快照不可变：提交 1 的内容行重读与写入时逐行一致。
    const firstRowsAgain = projectRowsOf(
      await listBySource(database().db, {
        projectId: active.projectId,
        sourceType: BRANCH_COMMIT_SOURCE,
        sourceId: firstBody.commit_id,
      }),
    );
    expect(firstRowsAgain).toEqual(firstRows);
    await expect(
      database().pool.query(
        `update "public"."paragraph_versions" set content = 'tamper' where source_id = $1`,
        [firstBody.commit_id],
      ),
    ).rejects.toThrow();

    // 段落行只增不减：被删的 p1 仍在 paragraphs 中，新段落 ID 不复用。
    const paragraphIdsAfterSecond = (
      await database()
        .db.select({ id: paragraphs.id })
        .from(paragraphs)
        .where(eq(paragraphs.projectId, active.projectId))
    ).map((row) => row.id);
    expect(new Set(paragraphIdsAfterSecond)).toEqual(new Set([p0, p1, added]));

    const commits = await database()
      .db.select({ seq: branchCommits.seq })
      .from(branchCommits)
      .where(eq(branchCommits.branchId, branchId))
      .orderBy(asc(branchCommits.seq));
    expect(commits.map((row) => row.seq)).toEqual([1, 2]);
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
