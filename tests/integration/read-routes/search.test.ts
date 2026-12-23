/**
 * 项目内搜索读路由集成测试（01 §5 第 19 行、01 §9 第 8 项、02 §10、02 §11）。
 *
 * 覆盖：
 * - 非成员 / 未登录 404，归档项目可见成员 410；
 * - 主干 / 分支（仅头提交、按分支可见性）/ 评论（按 MR 可见性）三类结果的裁剪；
 * - 夹心数据下分页并集等于可见集合、每页 total 与 snapshot_token 一致；
 * - q 非法、页大小越界、游标缺 snapshot_token 的错误码；
 * - LIKE 通配符转义、tombstone 不命中、snippet 截断 ≤ 200。
 */
import { randomUUID } from "node:crypto";

import { like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import {
  branchCommits,
  branches,
  comments,
  mergeRequestCollaborators,
  mergeRequests,
  paragraphs,
  paragraphVersions,
  projectMembers,
  projects,
  sessions,
  users,
} from "@db/schema";
import { computeContentHash } from "@server/domain";
import { ERROR_CODES } from "@server/http";
import {
  AUTHOR_ROLE,
  BRANCH_COMMIT_SOURCE,
  IN_REVIEW_AWAITING_REVIEWER,
  MAIN_REVISION_SOURCE,
  OWNER_ROLE,
  PENDING_ASSIGNMENT,
  REVIEWER_ROLE,
  type Database,
  type SourceType,
} from "@server/repositories";
import { closeServiceDatabase } from "@server/services";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { GET as getSearch } from "../../../app/api/projects/[slug]/search/route";
import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  expectCommonHeaders,
  expectRouteError,
  getRequest,
  installReadRouteRuntime,
  issueCookie,
  readJsonRecord,
  sortedKeys,
} from "./support";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const BASE_TIME = new Date("2026-01-01T00:00:00.000Z");
const atSeconds = (offset: number): Date => new Date(BASE_TIME.getTime() + offset * 1000);
const createPrefix = (label: string): string => `it-route-search-${label}-${randomUUID()}`;

const LIST_KEYS = ["items", "next_cursor", "snapshot_token", "total"];
const MAIN_ITEM_KEYS = ["kind", "paragraph_id", "snippet", "source"];
const BRANCH_ITEM_KEYS = ["branch_id", "kind", "paragraph_id", "snippet", "source"];
const COMMENT_ITEM_KEYS = ["comment_id", "kind", "mr_id", "snippet"];

interface VersionSeed {
  readonly projectId: string;
  readonly id: string;
  readonly paragraphId: string;
  readonly sourceType: SourceType;
  readonly sourceId: string;
  readonly position: number;
  readonly content: string;
  readonly isTombstone: boolean;
}

function versionRow(input: VersionSeed) {
  return {
    id: input.id,
    projectId: input.projectId,
    paragraphId: input.paragraphId,
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    position: input.position,
    content: input.content,
    contentHash: computeContentHash(input.content),
    isTombstone: input.isTombstone,
  };
}

type IdentityLabel = "owner" | "author" | "reviewer" | "collaborator" | "otherAuthor" | "outsider";

interface MainScenario {
  readonly slug: string;
  readonly projectId: string;
  readonly userId: Record<IdentityLabel, string>;
  readonly branchA: string;
  readonly branchB: string;
  readonly mrAuthor: string;
  readonly mrOther: string;
  readonly pMain: string;
  readonly pBranchA: string;
  readonly pBranchB: string;
  readonly commentAuthor: string;
  readonly commentOther: string;
}

async function seedMainScenario(
  db: Database,
  prefix: string,
  options: { archived?: boolean } = {},
): Promise<MainScenario> {
  const projectId = `${prefix}-project`;
  const slug = `${prefix}-slug`;
  await db.insert(projects).values({
    id: projectId,
    slug,
    name: `${prefix} 项目`,
    mainRevisionToken: `${prefix}-token-0`,
    archivedAt: options.archived === true ? atSeconds(30) : null,
  });

  const userId: Record<IdentityLabel, string> = {
    owner: `${prefix}-user-owner`,
    author: `${prefix}-user-author`,
    reviewer: `${prefix}-user-reviewer`,
    collaborator: `${prefix}-user-collaborator`,
    otherAuthor: `${prefix}-user-other-author`,
    outsider: `${prefix}-user-outsider`,
  };
  await db.insert(users).values(
    Object.values(userId).map((id) => ({
      id,
      emailNormalized: `${id}@example.test`,
      passwordHash: "argon2id$test",
      displayName: id,
      emailVerifiedAt: atSeconds(0),
    })),
  );
  await db.insert(projectMembers).values([
    { projectId, userId: userId.owner, role: OWNER_ROLE, joinedAt: atSeconds(0) },
    { projectId, userId: userId.author, role: AUTHOR_ROLE, joinedAt: atSeconds(1) },
    { projectId, userId: userId.reviewer, role: REVIEWER_ROLE, joinedAt: atSeconds(2) },
    { projectId, userId: userId.collaborator, role: AUTHOR_ROLE, joinedAt: atSeconds(3) },
    { projectId, userId: userId.otherAuthor, role: AUTHOR_ROLE, joinedAt: atSeconds(4) },
  ]);

  const branchA = `${prefix}-branch-a`;
  const branchB = `${prefix}-branch-b`;
  await db.insert(branches).values([
    { id: branchA, projectId, ownerId: userId.author, name: `${prefix}-branch-a-name` },
    { id: branchB, projectId, ownerId: userId.otherAuthor, name: `${prefix}-branch-b-name` },
  ]);
  const commitA1 = `${prefix}-commit-a1`;
  const commitA2 = `${prefix}-commit-a2`;
  const commitB1 = `${prefix}-commit-b1`;
  await db.insert(branchCommits).values([
    { id: commitA1, branchId: branchA, seq: 1, contentHash: `${prefix}-hash-a1` },
    { id: commitA2, branchId: branchA, seq: 2, contentHash: `${prefix}-hash-a2` },
    { id: commitB1, branchId: branchB, seq: 1, contentHash: `${prefix}-hash-b1` },
  ]);

  const pMain = `${prefix}-p-main`;
  const pTomb = `${prefix}-p-tomb`;
  const pOld = `${prefix}-p-old`;
  const pBranchA = `${prefix}-p-branch-a`;
  const pBranchB = `${prefix}-p-branch-b`;
  await db
    .insert(paragraphs)
    .values([pMain, pTomb, pOld, pBranchA, pBranchB].map((id) => ({ id, projectId })));
  await db.insert(paragraphVersions).values([
    versionRow({
      projectId,
      id: `${prefix}-v-main-0`,
      paragraphId: pMain,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: "0",
      position: 0,
      content: "主干段落 alpha 命中",
      isTombstone: false,
    }),
    // tombstone 故意写入正文：即使包含关键字，也不得命中（SQL 侧 is_tombstone = false）。
    versionRow({
      projectId,
      id: `${prefix}-v-main-1`,
      paragraphId: pTomb,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: "0",
      position: 1,
      content: "墓碑 alpha 命中",
      isTombstone: true,
    }),
    // 分支旧提交（seq 1）：只搜分支头提交，不应命中。
    versionRow({
      projectId,
      id: `${prefix}-v-old-0`,
      paragraphId: pOld,
      sourceType: BRANCH_COMMIT_SOURCE,
      sourceId: commitA1,
      position: 0,
      content: "旧提交 alpha 命中",
      isTombstone: false,
    }),
    versionRow({
      projectId,
      id: `${prefix}-v-branch-a-0`,
      paragraphId: pBranchA,
      sourceType: BRANCH_COMMIT_SOURCE,
      sourceId: commitA2,
      position: 0,
      content: "分支 alpha 命中",
      isTombstone: false,
    }),
    versionRow({
      projectId,
      id: `${prefix}-v-branch-b-0`,
      paragraphId: pBranchB,
      sourceType: BRANCH_COMMIT_SOURCE,
      sourceId: commitB1,
      position: 0,
      content: "他人分支 alpha 命中",
      isTombstone: false,
    }),
  ]);

  const mrAuthor = `${prefix}-mr-author`;
  const mrOther = `${prefix}-mr-other`;
  await db.insert(mergeRequests).values([
    {
      id: mrAuthor,
      projectId,
      authorId: userId.author,
      assigneeId: userId.reviewer,
      branchId: branchA,
      status: IN_REVIEW_AWAITING_REVIEWER,
      roundNumber: 1,
    },
    {
      id: mrOther,
      projectId,
      authorId: userId.otherAuthor,
      assigneeId: null,
      branchId: branchB,
      status: PENDING_ASSIGNMENT,
      roundNumber: 1,
    },
  ]);
  await db
    .insert(mergeRequestCollaborators)
    .values({ mrId: mrAuthor, userId: userId.collaborator });

  const commentAuthor = `${prefix}-c-author`;
  const commentOther = `${prefix}-c-other`;
  await db.insert(comments).values([
    {
      id: commentAuthor,
      mrId: mrAuthor,
      roundNumber: 1,
      authorId: userId.author,
      body: "评论 alpha 命中",
    },
    {
      id: commentOther,
      mrId: mrOther,
      roundNumber: 1,
      authorId: userId.otherAuthor,
      body: "他人评论 alpha 命中",
    },
  ]);

  return {
    slug,
    projectId,
    userId,
    branchA,
    branchB,
    mrAuthor,
    mrOther,
    pMain,
    pBranchA,
    pBranchB,
    commentAuthor,
    commentOther,
  };
}

interface LikeScenario {
  readonly slug: string;
  readonly ownerId: string;
  readonly paragraphId: Record<
    "percent" | "hundred" | "under" | "x" | "backslash" | "plain" | "long",
    string
  >;
}

async function seedLikeScenario(db: Database, prefix: string): Promise<LikeScenario> {
  const projectId = `${prefix}-project`;
  const slug = `${prefix}-slug`;
  const ownerId = `${prefix}-user-owner`;
  await db.insert(projects).values({
    id: projectId,
    slug,
    name: `${prefix} 项目`,
    mainRevisionToken: `${prefix}-token-0`,
  });
  await db.insert(users).values({
    id: ownerId,
    emailNormalized: `${ownerId}@example.test`,
    passwordHash: "argon2id$test",
    displayName: ownerId,
    emailVerifiedAt: atSeconds(0),
  });
  await db
    .insert(projectMembers)
    .values({ projectId, userId: ownerId, role: OWNER_ROLE, joinedAt: atSeconds(0) });

  const rows: readonly {
    readonly key: keyof LikeScenario["paragraphId"];
    readonly content: string;
  }[] = [
    { key: "percent", content: "进度 100% 完成" },
    { key: "hundred", content: "进度 100 完成" },
    { key: "under", content: "alpha_beta 变量" },
    { key: "x", content: "alphaXbeta 变量" },
    { key: "backslash", content: "路径 C:\\temp 目录" },
    { key: "plain", content: "路径 C:temp 目录" },
    { key: "long", content: `${"长".repeat(250)}alpha` },
  ];
  const paragraphId = Object.fromEntries(
    rows.map((row) => [row.key, `${prefix}-p-${row.key}`]),
  ) as LikeScenario["paragraphId"];
  await db.insert(paragraphs).values(rows.map((row) => ({ id: paragraphId[row.key], projectId })));
  await db.insert(paragraphVersions).values(
    rows.map((row, index) =>
      versionRow({
        projectId,
        id: `${prefix}-v-${index}`,
        paragraphId: paragraphId[row.key],
        sourceType: MAIN_REVISION_SOURCE,
        sourceId: "0",
        position: index,
        content: row.content,
        isTombstone: false,
      }),
    ),
  );
  return { slug, ownerId, paragraphId };
}

const CLEANUP_TARGETS =
  "paragraph_versions:project_id,paragraphs:project_id,comments:id," +
  "merge_request_collaborators:mr_id,merge_requests:project_id,branch_commits:branch_id," +
  "branches:project_id,member_removal_events:project_id,project_members:project_id," +
  "projects:id,users:id";

// paragraph_versions 的不可变触发器会拒绝 DELETE；清理时短暂停用（与内容测试同法）。
async function cleanupPrefix(handle: DatabaseHandle, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  await handle.db.delete(sessions).where(like(sessions.userId, pattern));
  await handle.pool.query(`alter table "public"."paragraph_versions" disable trigger user`);
  try {
    for (const target of CLEANUP_TARGETS.split(",")) {
      const [table, column] = target.split(":") as [string, string];
      await handle.pool.query(`delete from "public"."${table}" where ${column} like $1`, [pattern]);
    }
  } finally {
    await handle.pool.query(`alter table "public"."paragraph_versions" enable trigger user`);
  }
}

suite("项目内搜索读路由：可见性裁剪、匹配、分页与错误码", () => {
  const mainPrefix = createPrefix("main");
  const archivedPrefix = createPrefix("archived");
  const likePrefix = createPrefix("like");
  let handle: DatabaseHandle | undefined;
  let main: MainScenario;
  let archived: MainScenario;
  let likeScenario: LikeScenario;
  const cookieByUser = new Map<string, string>();

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    main = await seedMainScenario(database().db, mainPrefix);
    archived = await seedMainScenario(database().db, archivedPrefix, { archived: true });
    likeScenario = await seedLikeScenario(database().db, likePrefix);
    const context = installReadRouteRuntime(database().db);
    for (const label of [
      "owner",
      "author",
      "reviewer",
      "collaborator",
      "otherAuthor",
      "outsider",
    ] as const) {
      cookieByUser.set(label, await issueCookie(context, main.userId[label]));
    }
    cookieByUser.set("archivedOwner", await issueCookie(context, archived.userId.owner));
    cookieByUser.set("likeOwner", await issueCookie(context, likeScenario.ownerId));
  }, 60_000);

  afterAll(async () => {
    setAuthRuntime(null);
    if (handle !== undefined) {
      await cleanupPrefix(handle, mainPrefix);
      await cleanupPrefix(handle, archivedPrefix);
      await cleanupPrefix(handle, likePrefix);
      await handle.pool.end();
    }
    await closeServiceDatabase();
  }, 60_000);

  function cookieOf(label: string): string | undefined {
    return cookieByUser.get(label);
  }

  function searchRequest(
    slug: string,
    rid: string,
    label: string | undefined,
    query: string,
  ): Promise<Response> {
    const path = `/api/projects/${encodeURIComponent(slug)}/search${query}`;
    return getSearch(getRequest(path, rid, label === undefined ? undefined : cookieOf(label)), {
      params: Promise.resolve({ slug }),
    });
  }

  async function searchBody(
    slug: string,
    label: string,
    query: string,
  ): Promise<Record<string, unknown>> {
    const rid = `rid-search-${label}`;
    const response = await searchRequest(slug, rid, label, query);
    expect(response.status).toBe(200);
    expectCommonHeaders(response, rid);
    return readJsonRecord(response);
  }

  it("主编：主干 / 两条分支头提交 / 两条 MR 评论全部命中，墓碑与旧提交不命中", async () => {
    const body = await searchBody(main.slug, "owner", "?q=alpha");
    expect(sortedKeys(body)).toEqual(LIST_KEYS);
    expect(body["total"]).toBe(5);
    expect(body["next_cursor"]).toBeNull();
    const items = body["items"] as Array<Record<string, unknown>>;
    expect(items).toHaveLength(5);
    expect(sortedKeys(items[0] as Record<string, unknown>)).toEqual(MAIN_ITEM_KEYS);
    expect(sortedKeys(items[1] as Record<string, unknown>)).toEqual(BRANCH_ITEM_KEYS);
    expect(sortedKeys(items[3] as Record<string, unknown>)).toEqual(COMMENT_ITEM_KEYS);
    expect(items).toEqual([
      {
        kind: "paragraph",
        source: "main",
        paragraph_id: main.pMain,
        snippet: "主干段落 alpha 命中",
      },
      {
        kind: "paragraph",
        source: "branch",
        branch_id: main.branchA,
        paragraph_id: main.pBranchA,
        snippet: "分支 alpha 命中",
      },
      {
        kind: "paragraph",
        source: "branch",
        branch_id: main.branchB,
        paragraph_id: main.pBranchB,
        snippet: "他人分支 alpha 命中",
      },
      {
        kind: "comment",
        mr_id: main.mrAuthor,
        comment_id: main.commentAuthor,
        snippet: "评论 alpha 命中",
      },
      {
        kind: "comment",
        mr_id: main.mrOther,
        comment_id: main.commentOther,
        snippet: "他人评论 alpha 命中",
      },
    ]);
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("墓碑");
    expect(serialized).not.toContain("旧提交");
  });

  it("作者 / 审稿人 / 协作者只看自己可见的分支与评论，他人分支与他人评论不出现", async () => {
    const expected = [main.pMain, main.pBranchA, main.commentAuthor];
    for (const label of ["author", "reviewer", "collaborator"] as const) {
      const body = await searchBody(main.slug, label, "?q=alpha");
      expect(body["total"]).toBe(3);
      const items = body["items"] as Array<Record<string, unknown>>;
      expect(items.map((item) => item["paragraph_id"] ?? item["comment_id"])).toEqual(expected);
      expect(items.some((item) => item["branch_id"] === main.branchB)).toBe(false);
      expect(items.some((item) => item["comment_id"] === main.commentOther)).toBe(false);
    }
  });

  it("其他作者只看自己的分支与自己的 MR 评论", async () => {
    const body = await searchBody(main.slug, "otherAuthor", "?q=alpha");
    expect(body["total"]).toBe(3);
    const items = body["items"] as Array<Record<string, unknown>>;
    expect(items.map((item) => item["paragraph_id"] ?? item["comment_id"])).toEqual([
      main.pMain,
      main.pBranchB,
      main.commentOther,
    ]);
    expect(items.some((item) => item["branch_id"] === main.branchA)).toBe(false);
  });

  it("夹心数据下翻页并集等于可见集合，每页 total 与 snapshot_token 一致", async () => {
    const first = await searchBody(main.slug, "owner", "?q=alpha&page_size=2");
    expect(first["total"]).toBe(5);
    expect((first["items"] as unknown[]).length).toBe(2);
    const cursor = first["next_cursor"];
    expect(typeof cursor).toBe("string");
    const snapshotToken = first["snapshot_token"] as string;

    const second = await searchBody(
      main.slug,
      "owner",
      `?q=alpha&page_size=2&cursor=${encodeURIComponent(cursor as string)}&snapshot_token=${encodeURIComponent(snapshotToken)}`,
    );
    expect(second["total"]).toBe(5);
    expect((second["items"] as unknown[]).length).toBe(2);
    expect(second["snapshot_token"]).toBe(snapshotToken);

    const third = await searchBody(
      main.slug,
      "owner",
      `?q=alpha&page_size=2&cursor=${encodeURIComponent(second["next_cursor"] as string)}&snapshot_token=${encodeURIComponent(snapshotToken)}`,
    );
    expect(third["total"]).toBe(5);
    expect((third["items"] as unknown[]).length).toBe(1);
    expect(third["next_cursor"]).toBeNull();

    const union = [
      ...(first["items"] as unknown[]),
      ...(second["items"] as unknown[]),
      ...(third["items"] as unknown[]),
    ] as Array<Record<string, unknown>>;
    expect(union.map((item) => item["paragraph_id"] ?? item["comment_id"])).toEqual([
      main.pMain,
      main.pBranchA,
      main.pBranchB,
      main.commentAuthor,
      main.commentOther,
    ]);
  });

  it("非成员 / 未登录 404 not_found，不暴露项目内搜索的存在性", async () => {
    for (const label of ["outsider", undefined] as const) {
      const rid = `rid-search-invisible-${label ?? "anonymous"}`;
      const response = await searchRequest(main.slug, rid, label, "?q=alpha");
      await expectRouteError(response, 404, ERROR_CODES.not_found, rid);
    }
    // 不可见身份即使带着非法 page_size 也先判 404（可见性先于语义校验，01 §8 顺序 1）。
    const withBadPage = await searchRequest(
      main.slug,
      "rid-search-invisible-page",
      "outsider",
      "?q=alpha&page_size=101",
    );
    await expectRouteError(withBadPage, 404, ERROR_CODES.not_found, "rid-search-invisible-page");
  });

  it("不存在的项目 404；归档项目的可见成员 410 project_archived", async () => {
    const missing = await searchRequest(
      `${mainPrefix}-missing`,
      "rid-search-missing",
      "owner",
      "?q=alpha",
    );
    await expectRouteError(missing, 404, ERROR_CODES.not_found, "rid-search-missing");

    const archivedResponse = await searchRequest(
      archived.slug,
      "rid-search-archived",
      "archivedOwner",
      "?q=alpha",
    );
    await expectRouteError(
      archivedResponse,
      410,
      ERROR_CODES.project_archived,
      "rid-search-archived",
    );
  });

  it("q 缺失 / 空白 / 超长、未知或重复查询参数均 400 invalid_request", async () => {
    const cases: readonly string[] = [
      "?page_size=1",
      "?q=",
      "?q=%20%20",
      `?q=${"a".repeat(101)}`,
      "?q=alpha&foo=1",
      "?q=alpha&q=beta",
    ];
    for (const [index, query] of cases.entries()) {
      const rid = `rid-search-bad-q-${index}`;
      const response = await searchRequest(main.slug, rid, "owner", query);
      await expectRouteError(response, 400, ERROR_CODES.invalid_request, rid);
    }
  });

  it("页码越界 400 page_size_exceeded；带游标缺 snapshot_token 400 invalid_cursor", async () => {
    const exceeded = await searchRequest(
      main.slug,
      "rid-search-page-exceeded",
      "owner",
      "?q=alpha&page_size=101",
    );
    await expectRouteError(
      exceeded,
      400,
      ERROR_CODES.page_size_exceeded,
      "rid-search-page-exceeded",
    );

    const first = await searchBody(main.slug, "owner", "?q=alpha&page_size=1");
    const cursor = first["next_cursor"] as string;
    const missingSnapshot = await searchRequest(
      main.slug,
      "rid-search-missing-snapshot",
      "owner",
      `?q=alpha&page_size=1&cursor=${encodeURIComponent(cursor)}`,
    );
    await expectRouteError(
      missingSnapshot,
      400,
      ERROR_CODES.invalid_cursor,
      "rid-search-missing-snapshot",
    );
  });

  it("LIKE 通配符 % _ \\ 按字面量匹配；snippet 截断 ≤ 200 字符", async () => {
    const percent = await searchBody(
      likeScenario.slug,
      "likeOwner",
      `?q=${encodeURIComponent("100%")}`,
    );
    expect(percent["total"]).toBe(1);
    expect((percent["items"] as Array<Record<string, unknown>>)[0]).toEqual({
      kind: "paragraph",
      source: "main",
      paragraph_id: likeScenario.paragraphId.percent,
      snippet: "进度 100% 完成",
    });

    const underscore = await searchBody(likeScenario.slug, "likeOwner", "?q=alpha_beta");
    expect(underscore["total"]).toBe(1);
    expect((underscore["items"] as Array<Record<string, unknown>>)[0]?.["paragraph_id"]).toBe(
      likeScenario.paragraphId.under,
    );

    const backslash = await searchBody(
      likeScenario.slug,
      "likeOwner",
      `?q=${encodeURIComponent("C:\\temp")}`,
    );
    expect(backslash["total"]).toBe(1);
    expect((backslash["items"] as Array<Record<string, unknown>>)[0]?.["paragraph_id"]).toBe(
      likeScenario.paragraphId.backslash,
    );

    const alpha = await searchBody(likeScenario.slug, "likeOwner", "?q=alpha");
    const longItem = (alpha["items"] as Array<Record<string, unknown>>).find(
      (item) => item["paragraph_id"] === likeScenario.paragraphId.long,
    );
    expect(longItem).toBeDefined();
    expect((longItem?.["snippet"] as string).length).toBe(200);
  });
});
