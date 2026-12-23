/**
 * 分支详情读取的集成测试（01 §5 分支内容、01 §5.2、01 §6 不变量 5、02 §8、02 §10）。
 *
 * 覆盖：六类身份可见性、已解派/已移出/已移除 404、墓碑不外泄与 position 顺序、
 * writable 仅所有者 true、归档项目 404/410 边界。造数用唯一前缀并清理。
 */
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ProjectRole } from "@contracts/enums";
import type { DatabaseHandle } from "@db/client";
import {
  branchCommits,
  branches,
  mergeRequestCollaborators,
  mergeRequests,
  projectMembers,
  projects,
  users,
} from "@db/schema";
import { ERROR_CODES, HttpBoundaryError, errorHttpStatus } from "@server/http";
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
import { getBranchDetail } from "@server/services";

import { acquireContentLock, activeEntry, snapshotOf, tombstoneEntry } from "../content/support";
import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const BASE_TIME = new Date("2026-01-01T00:00:00.000Z");
const atSeconds = (offset: number): Date => new Date(BASE_TIME.getTime() + offset * 1000);
const createPrefix = (label: string): string => `it-svc-branches-${label}-${randomUUID()}`;

interface BranchScenario {
  readonly prefix: string;
  readonly projectId: string;
  readonly ownerId: string;
  readonly authorId: string;
  readonly otherAuthorId: string;
  readonly reviewerId: string;
  readonly deassignedReviewerId: string;
  readonly collaboratorId: string;
  readonly removedCollaboratorId: string;
  readonly removedOwnerId: string;
  readonly outsiderId: string;
  readonly branchAId: string;
  readonly branchAName: string;
  readonly branchBId: string;
  readonly branchCId: string;
  readonly mrB: string;
  readonly paragraphA0: string;
  readonly paragraphA1: string;
  readonly paragraphA2: string;
}

function userRow(id: string) {
  return {
    id,
    emailNormalized: `${id}@example.test`,
    passwordHash: "argon2id$test",
    displayName: `${id}-display`,
    emailVerifiedAt: BASE_TIME,
  };
}

async function seedBranchScenario(
  db: Database,
  prefix: string,
  options: { readonly archived?: boolean } = {},
): Promise<BranchScenario> {
  const projectId = `${prefix}-project`;
  await db.insert(projects).values({
    id: projectId,
    slug: `${prefix}-slug`,
    name: `${prefix} 项目`,
    intro: `${prefix} 简介`,
    mainRevisionToken: `${prefix}-main-token`,
    archivedAt: options.archived === true ? atSeconds(30) : null,
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
  });

  const ids = {
    ownerId: `${prefix}-user-owner`,
    authorId: `${prefix}-user-author`,
    otherAuthorId: `${prefix}-user-other-author`,
    reviewerId: `${prefix}-user-reviewer`,
    deassignedReviewerId: `${prefix}-user-deassigned`,
    collaboratorId: `${prefix}-user-collaborator`,
    removedCollaboratorId: `${prefix}-user-removed-collab`,
    removedOwnerId: `${prefix}-user-removed-owner`,
    outsiderId: `${prefix}-user-outsider`,
  };
  await db.insert(users).values(Object.values(ids).map(userRow));

  const member = (userId: string, role: ProjectRole, offset: number, removedOffset?: number) => ({
    projectId,
    userId,
    role,
    joinedAt: atSeconds(offset),
    removedAt: removedOffset === undefined ? null : atSeconds(removedOffset),
  });
  await db
    .insert(projectMembers)
    .values([
      member(ids.ownerId, OWNER_ROLE, 0),
      member(ids.authorId, AUTHOR_ROLE, 1),
      member(ids.otherAuthorId, AUTHOR_ROLE, 2),
      member(ids.reviewerId, REVIEWER_ROLE, 3),
      member(ids.deassignedReviewerId, REVIEWER_ROLE, 4),
      member(ids.collaboratorId, AUTHOR_ROLE, 5),
      member(ids.removedCollaboratorId, AUTHOR_ROLE, 6),
      member(ids.removedOwnerId, AUTHOR_ROLE, 7, 20),
    ]);

  const branchAId = `${prefix}-branch-a`;
  const branchAName = `${prefix}-branch-a-name`;
  const branchBId = `${prefix}-branch-b`;
  const branchCId = `${prefix}-branch-c`;
  const branchRow = (id: string, ownerId: string, name: string, abandonedMark: boolean) => ({
    id,
    projectId,
    ownerId,
    name,
    abandonedMark,
    createdAt: BASE_TIME,
  });
  await db
    .insert(branches)
    .values([
      branchRow(branchAId, ids.authorId, branchAName, false),
      branchRow(branchBId, ids.otherAuthorId, `${prefix}-branch-b-name`, false),
      branchRow(branchCId, ids.removedOwnerId, `${prefix}-branch-c-name`, true),
    ]);

  const commitA1 = `${prefix}-commit-a1`;
  const commitA2 = `${prefix}-commit-a2`;
  const commitRow = (id: string, branchId: string, seq: number) => ({
    id,
    branchId,
    seq,
    contentHash: `hash-${String(seq)}`,
    createdAt: atSeconds(seq),
  });
  await db
    .insert(branchCommits)
    .values([commitRow(commitA1, branchAId, 1), commitRow(commitA2, branchAId, 2)]);

  const paragraphs = await db.transaction(async (tx) => {
    const allocated = await allocateParagraphIds(tx, { projectId, count: 3 });
    const [p0, p1, p2] = allocated;
    if (p0 === undefined || p1 === undefined || p2 === undefined) {
      throw new Error("段落 ID 分配失败");
    }
    await insertSnapshot(tx, {
      projectId,
      sourceType: BRANCH_COMMIT_SOURCE,
      sourceId: commitA1,
      snapshot: snapshotOf([activeEntry(p0, 0, "旧第一段"), activeEntry(p1, 1, "旧第二段")]),
    });
    // 故意打乱数组顺序：渲染顺序只由 position 决定（05 §3.2 C3）。
    await insertSnapshot(tx, {
      projectId,
      sourceType: BRANCH_COMMIT_SOURCE,
      sourceId: commitA2,
      snapshot: snapshotOf([
        activeEntry(p2, 2, "第三段"),
        activeEntry(p0, 0, "第一段"),
        tombstoneEntry(p1, 1),
      ]),
    });
    return { p0, p1, p2 };
  });

  const mrB = `${prefix}-mr-b`;
  const mrRow = (
    id: string,
    authorId: string,
    assigneeId: string | null,
    branchId: string,
    offset: number,
  ) => ({
    id,
    projectId,
    authorId,
    assigneeId,
    branchId,
    status: IN_REVIEW_AWAITING_REVIEWER,
    roundNumber: 1,
    createdAt: atSeconds(offset),
    updatedAt: atSeconds(offset),
  });
  await db
    .insert(mergeRequests)
    .values([
      mrRow(`${prefix}-mr-a`, ids.authorId, ids.reviewerId, branchAId, 10),
      mrRow(mrB, ids.otherAuthorId, ids.deassignedReviewerId, branchBId, 11),
    ]);
  await db.insert(mergeRequestCollaborators).values([
    { mrId: `${prefix}-mr-a`, userId: ids.collaboratorId, createdAt: atSeconds(12) },
    { mrId: mrB, userId: ids.removedCollaboratorId, createdAt: atSeconds(13) },
  ]);

  return {
    prefix,
    projectId,
    ...ids,
    branchAId,
    branchAName,
    branchBId,
    branchCId,
    mrB,
    paragraphA0: paragraphs.p0,
    paragraphA1: paragraphs.p1,
    paragraphA2: paragraphs.p2,
  };
}

// paragraph_versions 的不可变触发器会拒绝 DELETE，清理时需短暂停用；与内容测试共用同一把锁。
async function cleanupPrefix(handle: DatabaseHandle, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  const tables: readonly (readonly [string, string])[] = [
    ["paragraph_versions", "project_id"],
    ["paragraphs", "project_id"],
    ["merge_request_collaborators", "mr_id"],
    ["merge_requests", "project_id"],
    ["branch_commits", "branch_id"],
    ["branches", "project_id"],
    ["main_revisions", "project_id"],
    ["project_members", "project_id"],
    ["projects", "id"],
    ["users", "id"],
  ];
  await handle.pool.query(`alter table "public"."paragraph_versions" disable trigger user`);
  try {
    for (const [table, column] of tables) {
      await handle.pool.query(`delete from "public"."${table}" where ${column} like $1`, [pattern]);
    }
  } finally {
    await handle.pool.query(`alter table "public"."paragraph_versions" enable trigger user`);
  }
}

async function rejection(run: () => Promise<unknown>): Promise<{ code: string; status: number }> {
  try {
    await run();
  } catch (error) {
    if (error instanceof HttpBoundaryError) {
      return { code: error.code, status: errorHttpStatus(error.code) };
    }
    throw error;
  }
  throw new Error("期望抛出 HttpBoundaryError，但调用成功返回");
}

async function expect404(run: () => Promise<unknown>): Promise<void> {
  expect(await rejection(run)).toEqual({ code: ERROR_CODES.not_found, status: 404 });
}

suite("分支详情：六类身份可见性、墓碑与归档", () => {
  const prefix = createPrefix("main");
  const archivedPrefix = createPrefix("archived");
  let handle: DatabaseHandle | undefined;
  let release: (() => Promise<void>) | undefined;
  let scenario: BranchScenario;
  let archived: BranchScenario;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }
  const deps = () => ({ executor: database().db });
  const detailOf = (actorId: string | null, branchId: string, projectId = scenario.projectId) =>
    getBranchDetail(actorId, projectId, branchId, deps());
  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    release = await acquireContentLock(handle);
    await cleanupPrefix(handle, prefix);
    await cleanupPrefix(handle, archivedPrefix);
    scenario = await seedBranchScenario(database().db, prefix);
    archived = await seedBranchScenario(database().db, archivedPrefix, { archived: true });
  }, 60_000);
  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupPrefix(handle, prefix);
      await cleanupPrefix(handle, archivedPrefix);
      await release?.();
      await handle.pool.end();
    }
  }, 60_000);
  describe("六类身份可见性", () => {
    it("主编 / 所有者 / 协作 / 审稿人可见，其他作者 / 非成员 / 未登录 404", async () => {
      const visible = [
        { actorId: scenario.ownerId, writable: false },
        { actorId: scenario.authorId, writable: true },
        { actorId: scenario.collaboratorId, writable: false },
        { actorId: scenario.reviewerId, writable: false },
      ];
      for (const item of visible) {
        const detail = await detailOf(item.actorId, scenario.branchAId);
        expect(detail).toEqual({
          id: scenario.branchAId,
          name: scenario.branchAName,
          owner_id: scenario.authorId,
          abandoned_mark: false,
          writable: item.writable,
          paragraphs: [
            { paragraph_id: scenario.paragraphA0, position: 0, content: "第一段" },
            { paragraph_id: scenario.paragraphA2, position: 2, content: "第三段" },
          ],
        });
      }
      for (const actorId of [scenario.otherAuthorId, scenario.outsiderId, null]) {
        await expect404(() => detailOf(actorId, scenario.branchAId));
      }
    });
    it("作者与审稿人看不到他人分支，分支所有者可见且可写", async () => {
      for (const actorId of [scenario.authorId, scenario.reviewerId, scenario.collaboratorId]) {
        await expect404(() => detailOf(actorId, scenario.branchBId));
      }
      const own = await detailOf(scenario.otherAuthorId, scenario.branchBId);
      expect(own.owner_id).toBe(scenario.otherAuthorId);
      expect(own.abandoned_mark).toBe(false);
      expect(own.writable).toBe(true);
      expect(own.paragraphs).toEqual([]);
    });
    it("主编可见已离开作者的分支，abandoned_mark 为 true 且不可写", async () => {
      const detail = await detailOf(scenario.ownerId, scenario.branchCId);
      expect(detail.owner_id).toBe(scenario.removedOwnerId);
      expect(detail.abandoned_mark).toBe(true);
      expect(detail.writable).toBe(false);
      expect(detail.paragraphs).toEqual([]);
    });
    it("分支不存在或跨项目 ID 返 404", async () => {
      await expect404(() => detailOf(scenario.ownerId, `${scenario.prefix}-missing-branch`));
      await expect404(() => detailOf(scenario.ownerId, scenario.branchAId, archived.projectId));
    });
  });
  describe("已解派 / 已移出 / 已移除成员（不变量 5）", () => {
    it("已解派审稿人立即 404", async () => {
      const before = await detailOf(scenario.deassignedReviewerId, scenario.branchBId);
      expect(before.writable).toBe(false);
      await database()
        .db.update(mergeRequests)
        .set({ assigneeId: null, status: PENDING_ASSIGNMENT })
        .where(eq(mergeRequests.id, scenario.mrB));
      await expect404(() => detailOf(scenario.deassignedReviewerId, scenario.branchBId));
    });
    it("已移出协作者立即 404", async () => {
      const before = await detailOf(scenario.removedCollaboratorId, scenario.branchBId);
      expect(before.writable).toBe(false);
      await database()
        .db.delete(mergeRequestCollaborators)
        .where(
          and(
            eq(mergeRequestCollaborators.mrId, scenario.mrB),
            eq(mergeRequestCollaborators.userId, scenario.removedCollaboratorId),
          ),
        );
      await expect404(() => detailOf(scenario.removedCollaboratorId, scenario.branchBId));
    });

    it("已移除成员按「已登录非成员」求值：连自己曾拥有的分支也 404（01 §5.2）", async () => {
      await expect404(() => detailOf(scenario.removedOwnerId, scenario.branchCId));
    });
  });

  describe("归档项目（02 §8）", () => {
    it("可见成员访问分支返 410 project_archived，不可见身份仍 404", async () => {
      for (const actorId of [archived.ownerId, archived.authorId, archived.reviewerId]) {
        const result = await rejection(() =>
          detailOf(actorId, archived.branchAId, archived.projectId),
        );
        expect(result).toEqual({ code: ERROR_CODES.project_archived, status: 410 });
      }
      for (const actorId of [archived.outsiderId, null]) {
        await expect404(() => detailOf(actorId, archived.branchAId, archived.projectId));
      }
    });
  });
});
