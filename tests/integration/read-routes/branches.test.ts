/**
 * 分支详情读路由的集成测试（01 §5、01 §6 不变量 5、02 §8、§10、§11）。
 * 真实库、唯一前缀造数并清理；断言状态码、响应键集、错误码与字段值。
 */
import { randomUUID } from "node:crypto";

import { and, eq, like } from "drizzle-orm";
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
  sessions,
  users,
} from "@db/schema";
import { ERROR_CODES } from "@server/http";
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
import { closeServiceDatabase } from "@server/services";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { GET as getBranchRoute } from "../../../app/api/projects/[slug]/branches/[branchId]/route";
import { activeEntry, acquireContentLock, snapshotOf, tombstoneEntry } from "../content/support";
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
const createPrefix = (label: string): string => `it-route-branches-${label}-${randomUUID()}`;
const DETAIL_KEYS = ["abandoned_mark", "id", "name", "owner_id", "paragraphs", "writable"];
const PARAGRAPH_KEYS = ["content", "paragraph_id", "position"];
const IDS = ["owner", "author", "other", "reviewer", "deassign", "collab", "rmCollab"] as const;
const ALL = [...IDS, "outsider"] as const;
type Identity = (typeof ALL)[number];

async function seedScenario(db: Database, prefix: string, archived = false) {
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
      displayName: id,
      emailVerifiedAt: BASE_TIME,
    })),
  );
  const member = (label: Identity, role: ProjectRole, at: number, removedAt?: number) => ({
    projectId,
    userId: userId[label],
    role,
    joinedAt: atSeconds(at),
    removedAt: removedAt === undefined ? null : atSeconds(removedAt),
  });
  await db
    .insert(projectMembers)
    .values([
      member("owner", OWNER_ROLE, 0),
      member("author", AUTHOR_ROLE, 1),
      member("other", AUTHOR_ROLE, 2),
      member("reviewer", REVIEWER_ROLE, 3),
      member("deassign", REVIEWER_ROLE, 4),
      member("collab", AUTHOR_ROLE, 5),
      member("rmCollab", AUTHOR_ROLE, 6),
    ]);

  const branchAId = `${prefix}-branch-a`;
  const branchAName = `${prefix}-branch-a-name`;
  const branchBId = `${prefix}-branch-b`;
  const branchRow = (id: string, owner: Identity, name: string, abandonedMark = false) => ({
    id,
    projectId,
    ownerId: userId[owner],
    name,
    abandonedMark,
  });
  await db
    .insert(branches)
    .values([
      branchRow(branchAId, "author", branchAName),
      branchRow(branchBId, "other", `${prefix}-branch-b-name`),
    ]);

  const commitA1 = `${prefix}-commit-a1`;
  const commitA2 = `${prefix}-commit-a2`;
  await db.insert(branchCommits).values([
    { id: commitA1, branchId: branchAId, seq: 1, contentHash: "hash-1" },
    { id: commitA2, branchId: branchAId, seq: 2, contentHash: "hash-2" },
  ]);
  const paragraphs = await db.transaction(async (tx) => {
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
    await snap(commitA1, [activeEntry(p0, 0, "旧第一段"), activeEntry(p1, 1, "旧第二段")]);
    // 打乱顺序并带 tombstone：响应必须按 position 升序且不含墓碑（02 §2.1.4、§2.1.6）。
    await snap(commitA2, [
      activeEntry(p2, 2, "第三段"),
      activeEntry(p0, 0, "第一段"),
      tombstoneEntry(p1, 1),
    ]);
    return { p0, p2 };
  });

  const mrA = `${prefix}-mr-a`;
  const mrB = `${prefix}-mr-b`;
  const mrRow = (id: string, author: Identity, assignee: Identity, branchId: string) => ({
    id,
    projectId,
    authorId: userId[author],
    assigneeId: userId[assignee],
    branchId,
    status: IN_REVIEW_AWAITING_REVIEWER,
    roundNumber: 1,
  });
  await db
    .insert(mergeRequests)
    .values([
      mrRow(mrA, "author", "reviewer", branchAId),
      mrRow(mrB, "other", "deassign", branchBId),
    ]);
  await db.insert(mergeRequestCollaborators).values([
    { mrId: mrA, userId: userId.collab },
    { mrId: mrB, userId: userId.rmCollab },
  ]);
  return {
    slug,
    branchAId,
    branchAName,
    branchBId,
    mrB,
    p0: paragraphs.p0,
    p2: paragraphs.p2,
    userId,
  };
}

// paragraph_versions 的不可变触发器会拒绝 DELETE，清理时短暂停用；与内容测试共用同一把锁。
async function cleanupPrefix(handle: DatabaseHandle, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  await handle.db.delete(sessions).where(like(sessions.userId, pattern));
  const targets =
    "paragraph_versions:project_id,paragraphs:project_id,merge_request_collaborators:mr_id," +
    "merge_requests:project_id,branch_commits:branch_id,branches:project_id," +
    "project_members:project_id,projects:id,users:id";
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

type Scenario = Awaited<ReturnType<typeof seedScenario>>;

suite("分支详情读路由：可见性、投影与归档", () => {
  const prefix = createPrefix("main");
  const archivedPrefix = createPrefix("archived");
  let handle: DatabaseHandle | undefined;
  let release: (() => Promise<void>) | undefined;
  let scenario: Scenario;
  let archived: Scenario;
  const cookieByUser = new Map<string, string>();

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    release = await acquireContentLock(handle);
    await cleanupPrefix(handle, prefix);
    await cleanupPrefix(handle, archivedPrefix);
    scenario = await seedScenario(database().db, prefix);
    archived = await seedScenario(database().db, archivedPrefix, true);
    const context = installReadRouteRuntime(database().db);
    for (const s of [scenario, archived]) {
      for (const userId of Object.values(s.userId)) {
        cookieByUser.set(userId, await issueCookie(context, userId));
      }
    }
  }, 60_000);

  afterAll(async () => {
    setAuthRuntime(null);
    if (handle !== undefined) {
      await cleanupPrefix(handle, prefix);
      await cleanupPrefix(handle, archivedPrefix);
      await release?.();
      await handle.pool.end();
    }
    await closeServiceDatabase();
  }, 60_000);

  function branchRequest(
    userId: Identity | null,
    slug: string,
    branchId: string,
    rid: string,
    from: Scenario = scenario,
  ): Promise<Response> {
    const cookie = userId === null ? undefined : cookieByUser.get(from.userId[userId]);
    return getBranchRoute(
      getRequest(
        `/api/projects/${encodeURIComponent(slug)}/branches/${encodeURIComponent(branchId)}`,
        rid,
        cookie,
      ),
      { params: Promise.resolve({ slug, branchId }) },
    );
  }

  it("可见性矩阵：主编/所有者/协作者/被指派审稿人 200，其余 404；键集与段落投影固定", async () => {
    const visible: readonly (readonly [Identity, boolean])[] = [
      ["owner", false],
      ["author", true],
      ["collab", false],
      ["reviewer", false],
    ];
    for (const [identity, writable] of visible) {
      const rid = `rid-branch-visible-${identity}`;
      const response = await branchRequest(identity, scenario.slug, scenario.branchAId, rid);
      expect(response.status).toBe(200);
      expectCommonHeaders(response, rid);
      const body = await readJsonRecord(response);
      expect(sortedKeys(body)).toEqual(DETAIL_KEYS);
      expect(body).toEqual({
        id: scenario.branchAId,
        name: scenario.branchAName,
        owner_id: scenario.userId.author,
        abandoned_mark: false,
        writable,
        paragraphs: [
          { paragraph_id: scenario.p0, position: 0, content: "第一段" },
          { paragraph_id: scenario.p2, position: 2, content: "第三段" },
        ],
      });
      for (const paragraph of body["paragraphs"] as Array<Record<string, unknown>>) {
        expect(sortedKeys(paragraph)).toEqual(PARAGRAPH_KEYS);
      }
    }
    for (const identity of ["other", "outsider", null] as const) {
      const rid = `rid-branch-invisible-${identity ?? "anonymous"}`;
      await expectRouteError(
        await branchRequest(identity, scenario.slug, scenario.branchAId, rid),
        404,
        ERROR_CODES.not_found,
        rid,
      );
    }
  });

  it("writable 仅分支所有者 true：主编读他人分支只读，非所有者不可见", async () => {
    const ownerRid = "rid-branch-b-owner";
    const ownerResponse = await branchRequest("owner", scenario.slug, scenario.branchBId, ownerRid);
    expect(ownerResponse.status).toBe(200);
    const ownerBody = await readJsonRecord(ownerResponse);
    expect(sortedKeys(ownerBody)).toEqual(DETAIL_KEYS);
    expect(ownerBody["owner_id"]).toBe(scenario.userId.other);
    expect(ownerBody["writable"]).toBe(false);
    expect(ownerBody["paragraphs"]).toEqual([]);

    for (const identity of ["author", "reviewer", "collab"] as const) {
      const rid = `rid-branch-b-${identity}`;
      await expectRouteError(
        await branchRequest(identity, scenario.slug, scenario.branchBId, rid),
        404,
        ERROR_CODES.not_found,
        rid,
      );
    }
    const ownRid = "rid-branch-b-owner-self";
    const ownResponse = await branchRequest("other", scenario.slug, scenario.branchBId, ownRid);
    expect(ownResponse.status).toBe(200);
    expect((await readJsonRecord(ownResponse))["writable"]).toBe(true);
  });

  it("不变量 5：已解派审稿人与已移出协作者立即 404", async () => {
    const cases = ["deassign", "rmCollab"] as const;
    for (const identity of cases) {
      const rid = `rid-branch-b-${identity}-before`;
      const response = await branchRequest(identity, scenario.slug, scenario.branchBId, rid);
      expect(response.status).toBe(200);
      expect((await readJsonRecord(response))["writable"]).toBe(false);
    }
    await database()
      .db.update(mergeRequests)
      .set({ assigneeId: null, status: PENDING_ASSIGNMENT })
      .where(eq(mergeRequests.id, scenario.mrB));
    await database()
      .db.delete(mergeRequestCollaborators)
      .where(
        and(
          eq(mergeRequestCollaborators.mrId, scenario.mrB),
          eq(mergeRequestCollaborators.userId, scenario.userId.rmCollab),
        ),
      );
    for (const identity of cases) {
      const rid = `rid-branch-b-${identity}-after`;
      await expectRouteError(
        await branchRequest(identity, scenario.slug, scenario.branchBId, rid),
        404,
        ERROR_CODES.not_found,
        rid,
      );
    }
  });

  it("归档项目：可见成员 410 project_archived，不可见身份仍 404", async () => {
    for (const identity of ["owner", "author", "collab", "reviewer"] as const) {
      const rid = `rid-archived-branch-${identity}`;
      await expectRouteError(
        await branchRequest(identity, archived.slug, archived.branchAId, rid, archived),
        410,
        ERROR_CODES.project_archived,
        rid,
      );
    }
    for (const identity of ["outsider", null] as const) {
      const rid = `rid-archived-branch-hidden-${identity ?? "anonymous"}`;
      await expectRouteError(
        await branchRequest(identity, archived.slug, archived.branchAId, rid, archived),
        404,
        ERROR_CODES.not_found,
        rid,
      );
    }
  });

  it("不存在分支与跨项目分支 ID 一律 404 not_found", async () => {
    for (const branchId of ["missing-branch", archived.branchAId]) {
      const rid = `rid-branch-missing-${branchId}`;
      await expectRouteError(
        await branchRequest("owner", scenario.slug, branchId, rid),
        404,
        ERROR_CODES.not_found,
        rid,
      );
    }
  });
});
