/**
 * 分支列表 / 项目设置 / 轮次对比集成测试夹具。
 */
import { randomUUID } from "node:crypto";

import { like } from "drizzle-orm";

import type { MrStatus, ProjectRole } from "@contracts/enums";
import type { DatabaseHandle } from "@db/client";
import {
  branchCommits,
  branches,
  mergeRequestCollaborators,
  mergeRequestRounds,
  mergeRequests,
  projectMembers,
  projects,
  sessions,
  users,
} from "@db/schema";
import {
  AUTHOR_ROLE,
  BRANCH_COMMIT_SOURCE,
  IN_REVIEW_AWAITING_REVIEWER,
  OWNER_ROLE,
  PENDING_ASSIGNMENT,
  REVIEWER_ROLE,
  allocateParagraphIds,
  insertSnapshot,
} from "@server/repositories";
import type { Database } from "@server/repositories";

import { activeEntry, snapshotOf, tombstoneEntry } from "../content/support";

export const BASE_TIME = new Date("2026-01-01T00:00:00.000Z");
export const atSeconds = (offset: number): Date => new Date(BASE_TIME.getTime() + offset * 1000);
export const createPrefix = (label: string): string => `it-branch-list-${label}-${randomUUID()}`;
export const IDS = ["owner", "author", "other", "reviewer", "collab"] as const;
const ALL = [...IDS, "outsider"] as const;
export type Identity = (typeof ALL)[number];
export const ITEM_KEYS = [
  "abandoned_mark",
  "branch_id",
  "created_at",
  "latest_mr",
  "name",
  "owner_display_name",
  "owner_id",
  "writable",
];
export const ROUND_KEYS = ["created_at", "paragraphs", "round_number", "voided", "voided_at"];
export const PARAGRAPH_KEYS = ["content", "paragraph_id", "position"];

export async function seedScenario(db: Database, prefix: string, archived = false) {
  const projectId = `${prefix}-project`;
  const slug = `${prefix}-slug`;
  await db.insert(projects).values({
    id: projectId,
    slug,
    name: `${prefix} 项目`,
    intro: `${prefix} 简介`,
    mainRevisionToken: `${prefix}-main-token`,
    archivedAt: archived ? atSeconds(30) : null,
  });
  const userId = Object.fromEntries(
    ALL.map((label) => [label, `${prefix}-user-${label}`]),
  ) as Record<Identity, string>;
  await db.insert(users).values(
    Object.values(userId).map((id) => ({
      id,
      emailNormalized: `${id}@example.test`,
      passwordHash: "argon2id$test",
      displayName: `${prefix}-${id}`,
      emailVerifiedAt: BASE_TIME,
    })),
  );
  const member = (label: Identity, role: ProjectRole, at: number) => ({
    projectId,
    userId: userId[label],
    role,
    joinedAt: atSeconds(at),
  });
  await db
    .insert(projectMembers)
    .values([
      member("owner", OWNER_ROLE, 0),
      member("author", AUTHOR_ROLE, 1),
      member("other", AUTHOR_ROLE, 2),
      member("reviewer", REVIEWER_ROLE, 3),
      member("collab", AUTHOR_ROLE, 4),
    ]);

  const bOwner = `${prefix}-branch-owner`;
  const bAuthor = `${prefix}-branch-author`;
  const bOther = `${prefix}-branch-other`;
  await db.insert(branches).values([
    {
      id: bOwner,
      projectId,
      ownerId: userId.owner,
      name: "owner-branch",
      createdAt: atSeconds(10),
    },
    {
      id: bAuthor,
      projectId,
      ownerId: userId.author,
      name: "author-branch",
      createdAt: atSeconds(20),
    },
    {
      id: bOther,
      projectId,
      ownerId: userId.other,
      name: "other-branch",
      createdAt: atSeconds(30),
    },
  ]);

  const commitA1 = `${prefix}-commit-a1`;
  const commitA2 = `${prefix}-commit-a2`;
  await db.insert(branchCommits).values([
    { id: commitA1, branchId: bAuthor, seq: 1, contentHash: "hash-1" },
    { id: commitA2, branchId: bAuthor, seq: 2, contentHash: "hash-2" },
  ]);
  const ids = await db.transaction(async (tx) => {
    const [p0, p1, p2] = await allocateParagraphIds(tx, { projectId, count: 3 });
    if (p0 === undefined || p1 === undefined || p2 === undefined) {
      throw new Error("段落 ID 分配失败");
    }
    const snap = (sourceId: string, entries: Parameters<typeof snapshotOf>[0]) =>
      insertSnapshot(tx, {
        projectId,
        sourceType: BRANCH_COMMIT_SOURCE,
        sourceId,
        snapshot: snapshotOf(entries),
      });
    await snap(commitA1, [activeEntry(p0, 0, "第一段"), activeEntry(p1, 1, "第二段")]);
    await snap(commitA2, [
      activeEntry(p2, 2, "新段落"),
      activeEntry(p0, 0, "第一段改"),
      tombstoneEntry(p1, 1),
    ]);
    return { p0, p1, p2 };
  });

  const mrOwner = `${prefix}-mr-owner`;
  const mrAuthor = `${prefix}-mr-author`;
  const mrOther = `${prefix}-mr-other`;
  const mrNewer = `${prefix}-mr-newer`;
  const mrRow = (
    id: string,
    author: Identity,
    assignee: Identity | null,
    branchId: string,
    createdAt: number,
    status: MrStatus = IN_REVIEW_AWAITING_REVIEWER,
    roundNumber = 1,
  ) => ({
    id,
    projectId,
    authorId: userId[author],
    assigneeId: assignee === null ? null : userId[assignee],
    branchId,
    status,
    roundNumber,
    createdAt: atSeconds(createdAt),
    updatedAt: atSeconds(createdAt),
  });
  await db
    .insert(mergeRequests)
    .values([
      mrRow(mrOwner, "owner", null, bOwner, 300, PENDING_ASSIGNMENT),
      mrRow(mrAuthor, "author", "reviewer", bAuthor, 100, IN_REVIEW_AWAITING_REVIEWER, 2),
      mrRow(mrOther, "other", "reviewer", bOther, 400),
      mrRow(mrNewer, "other", "reviewer", bOther, 500, PENDING_ASSIGNMENT),
    ]);
  await db.insert(mergeRequestCollaborators).values([{ mrId: mrOther, userId: userId.collab }]);
  await db.insert(mergeRequestRounds).values([
    {
      id: `${mrAuthor}-round-1`,
      mrId: mrAuthor,
      roundNumber: 1,
      createdAt: atSeconds(100),
      voidedAt: atSeconds(250),
      voidedByEvent: "resubmit",
      headRevisionInternal: commitA1,
    },
    {
      id: `${mrAuthor}-round-2`,
      mrId: mrAuthor,
      roundNumber: 2,
      createdAt: atSeconds(260),
      headRevisionInternal: commitA2,
    },
    {
      id: `${mrOther}-round-1`,
      mrId: mrOther,
      roundNumber: 1,
      createdAt: atSeconds(400),
      headRevisionInternal: null,
    },
  ]);

  return {
    slug,
    projectId,
    userId,
    bOwner,
    bAuthor,
    bOther,
    mrOwner,
    mrAuthor,
    mrOther,
    mrNewer,
    ids,
  };
}

export async function cleanupPrefix(handle: DatabaseHandle, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  await handle.db.delete(sessions).where(like(sessions.userId, pattern));
  const targets =
    "paragraph_versions:project_id,paragraphs:project_id,merge_request_collaborators:mr_id," +
    "merge_request_rounds:mr_id,merge_requests:project_id,branch_commits:branch_id," +
    "branches:project_id,project_members:project_id,projects:id,users:id";
  await handle.pool.query(`alter table "public"."paragraph_versions" disable trigger user`);
  try {
    for (const target of targets.split(",")) {
      const [table, column] = target.split(":");
      await handle.pool.query(`delete from "public"."${table}" where ${column} like $1`, [pattern]);
    }
  } finally {
    await handle.pool.query(`alter table "public"."paragraph_versions" enable trigger user`);
  }
}

export type Scenario = Awaited<ReturnType<typeof seedScenario>>;
