/**
 * 项目内搜索读路由集成测试夹具与清理助手。
 */
import { randomUUID } from "node:crypto";

import { like } from "drizzle-orm";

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

export const BASE_TIME = new Date("2026-01-01T00:00:00.000Z");
export const atSeconds = (offset: number): Date => new Date(BASE_TIME.getTime() + offset * 1000);
export const createPrefix = (label: string): string => `it-route-search-${label}-${randomUUID()}`;

export const LIST_KEYS = ["items", "next_cursor", "snapshot_token", "total"];
export const MAIN_ITEM_KEYS = ["kind", "paragraph_id", "snippet", "source"];
export const BRANCH_ITEM_KEYS = ["branch_id", "kind", "paragraph_id", "snippet", "source"];
export const COMMENT_ITEM_KEYS = ["comment_id", "kind", "mr_id", "snippet"];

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

export interface MainScenario {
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

export async function seedMainScenario(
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

export interface LikeScenario {
  readonly slug: string;
  readonly ownerId: string;
  readonly paragraphId: Record<
    "percent" | "hundred" | "under" | "x" | "backslash" | "plain" | "long",
    string
  >;
}

export async function seedLikeScenario(db: Database, prefix: string): Promise<LikeScenario> {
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
export async function cleanupPrefix(handle: DatabaseHandle, prefix: string): Promise<void> {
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
