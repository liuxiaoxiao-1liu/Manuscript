/**
 * 只读服务的可见性集成测试（01 §5、01 §5.2、02 §10、02 §8）。
 *
 * 覆盖：项目概览 / 成员列表 / 我的项目 / MR 详情 × 六类身份，外加归档 410、
 * 已移除成员 404、跨项目 ID 404。造数用唯一前缀，用例结束后清理。
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { mergeRequests, projectMembers, users } from "@db/schema";

import { ERROR_CODES, HttpBoundaryError, errorHttpStatus } from "@server/http";
import { AUTHOR_ROLE, OWNER_ROLE, REVIEWER_ROLE } from "@server/repositories";
import {
  getMrDetail,
  getProjectOverview,
  listActiveMembers,
  listMergeRequests,
  listMyProjects,
} from "@server/services";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  atSeconds,
  cleanupServicePrefix,
  createServicePrefix,
  seedScenario,
  seedSoloProject,
  STATUS_IN_REVIEW,
  type ScenarioIds,
} from "./support/read-fixtures";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

interface Rejection {
  readonly code: string;
  readonly status: number;
}

async function rejection(run: () => Promise<unknown>): Promise<Rejection> {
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

suite("只读服务的可见性（六类身份 × 项目概览 / 成员列表 / MR 详情 / 我的项目）", () => {
  const prefix = createServicePrefix("visibility");
  const archivedPrefix = createServicePrefix("archived");
  const soloPrefix = createServicePrefix("solo");
  const stackedPrefix = createServicePrefix("stacked");

  let handle: DatabaseHandle | undefined;
  let scenario: ScenarioIds;
  let archived: ScenarioIds;
  let solo: { projectId: string; slug: string; userId: string };
  let stacked: ScenarioIds;
  let stackedReviewerOwnerId: string;
  let stackedAuthorOwnerId: string;
  let stackedAssigneeMrId: string;
  let stackedAuthorMrId: string;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    scenario = await seedScenario(database().db, prefix);
    archived = await seedScenario(database().db, archivedPrefix, { archived: true });
    solo = await seedSoloProject(database().db, soloPrefix);
    stacked = await seedScenario(database().db, stackedPrefix);

    // 03 §3 叠加身份：审稿人 + 主编、发起人 + 主编。独立项目避免影响其他用例的成员数断言。
    stackedReviewerOwnerId = `${stackedPrefix}-user-reviewer-owner`;
    stackedAuthorOwnerId = `${stackedPrefix}-user-author-owner`;
    await database()
      .db.insert(users)
      .values([
        {
          id: stackedReviewerOwnerId,
          emailNormalized: `${stackedReviewerOwnerId}@example.test`,
          passwordHash: "argon2id$test",
          displayName: stackedReviewerOwnerId,
          emailVerifiedAt: atSeconds(0),
        },
        {
          id: stackedAuthorOwnerId,
          emailNormalized: `${stackedAuthorOwnerId}@example.test`,
          passwordHash: "argon2id$test",
          displayName: stackedAuthorOwnerId,
          emailVerifiedAt: atSeconds(0),
        },
      ]);
    await database()
      .db.insert(projectMembers)
      .values([
        {
          projectId: stacked.projectId,
          userId: stackedReviewerOwnerId,
          role: OWNER_ROLE,
          joinedAt: atSeconds(6),
        },
        {
          projectId: stacked.projectId,
          userId: stackedReviewerOwnerId,
          role: REVIEWER_ROLE,
          joinedAt: atSeconds(6),
        },
        {
          projectId: stacked.projectId,
          userId: stackedAuthorOwnerId,
          role: OWNER_ROLE,
          joinedAt: atSeconds(7),
        },
        {
          projectId: stacked.projectId,
          userId: stackedAuthorOwnerId,
          role: AUTHOR_ROLE,
          joinedAt: atSeconds(7),
        },
      ]);

    stackedAssigneeMrId = stacked.mrInReview;
    await database()
      .db.update(mergeRequests)
      .set({ assigneeId: stackedReviewerOwnerId })
      .where(eq(mergeRequests.id, stackedAssigneeMrId));

    stackedAuthorMrId = `${stackedPrefix}-mr-author-owner`;
    await database()
      .db.insert(mergeRequests)
      .values({
        id: stackedAuthorMrId,
        projectId: stacked.projectId,
        authorId: stackedAuthorOwnerId,
        assigneeId: stacked.reviewerId,
        branchId: stacked.branchId,
        status: STATUS_IN_REVIEW,
        roundNumber: 1,
        createdAt: atSeconds(8),
        updatedAt: atSeconds(8),
      });
  }, 60_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupServicePrefix(handle.db, prefix);
      await cleanupServicePrefix(handle.db, archivedPrefix);
      await cleanupServicePrefix(handle.db, soloPrefix);
      await cleanupServicePrefix(handle.db, stackedPrefix);
      await handle.pool.end();
    }
  }, 60_000);

  describe("项目概览", () => {
    it("未登录只拿到白名单字段，角色并集为空（读者=无角色）", async () => {
      const overview = await getProjectOverview(null, scenario.slug, { executor: database().db });

      expect(Object.keys(overview).sort()).toEqual([
        "archived",
        "intro",
        "name",
        "read_only",
        "slug",
        "viewer_roles",
      ]);
      expect(overview.slug).toBe(scenario.slug);
      expect(overview.name).toBe(scenario.name);
      expect(overview.intro).toBe(scenario.intro);
      expect(overview.archived).toBe(false);
      expect(overview.read_only).toBe(false);
      expect(overview.viewer_roles).toEqual([]);
    });

    it("成员各自拿到自己的角色并集，非成员与已移除成员为空", async () => {
      const deps = { executor: database().db };

      expect(
        (await getProjectOverview(scenario.ownerId, scenario.slug, deps)).viewer_roles,
      ).toEqual(["OWNER"]);
      expect(
        (await getProjectOverview(scenario.authorId, scenario.slug, deps)).viewer_roles,
      ).toEqual(["AUTHOR"]);
      expect(
        (await getProjectOverview(scenario.reviewerId, scenario.slug, deps)).viewer_roles,
      ).toEqual(["REVIEWER"]);
      expect(
        (await getProjectOverview(scenario.collaboratorId, scenario.slug, deps)).viewer_roles,
      ).toEqual(["AUTHOR"]);
      expect(
        (await getProjectOverview(scenario.outsiderId, scenario.slug, deps)).viewer_roles,
      ).toEqual([]);
      expect(
        (await getProjectOverview(scenario.removedId, scenario.slug, deps)).viewer_roles,
      ).toEqual([]);
    });

    it("slug 不存在返 404 not_found", async () => {
      const result = await rejection(() =>
        getProjectOverview(scenario.ownerId, `${prefix}-missing-slug`, { executor: database().db }),
      );
      expect(result).toEqual({ code: ERROR_CODES.not_found, status: 404 });
    });

    it("归档项目的基本信息仍可读，并标记只读（02 §8）", async () => {
      const overview = await getProjectOverview(archived.ownerId, archived.slug, {
        executor: database().db,
      });
      expect(overview.archived).toBe(true);
      expect(overview.read_only).toBe(true);
      expect(overview.viewer_roles).toEqual(["OWNER"]);
    });
  });

  describe("成员列表", () => {
    it("主编可见全部有效成员，一行一人且角色合并", async () => {
      const result = await listActiveMembers(scenario.ownerId, scenario.projectId, {
        executor: database().db,
      });

      expect(result.total).toBe(5);
      expect(result.items.map((entry) => entry.user_id)).toEqual([
        scenario.ownerId,
        scenario.authorId,
        scenario.reviewerId,
        scenario.collaboratorId,
        scenario.otherAuthorId,
      ]);
      expect(result.items.map((entry) => entry.roles)).toEqual([
        ["OWNER"],
        ["AUTHOR"],
        ["REVIEWER"],
        ["AUTHOR"],
        ["AUTHOR"],
      ]);
      expect(result.items[0]?.joined_at).toBe("2026-01-01T00:00:00.000Z");
      // 01 §5.2：已移除成员不出现在成员列表。
      expect(result.items.some((entry) => entry.user_id === scenario.removedId)).toBe(false);
    });

    it("非主编（作者 / 审稿人 / 协作者 / 非成员 / 已移除 / 未登录）一律 404", async () => {
      const deps = { executor: database().db };
      const projectId = scenario.projectId;

      for (const actorId of [
        scenario.authorId,
        scenario.reviewerId,
        scenario.collaboratorId,
        scenario.outsiderId,
        scenario.removedId,
        null,
      ]) {
        const result = await rejection(() => listActiveMembers(actorId, projectId, deps));
        expect(result).toEqual({ code: ERROR_CODES.not_found, status: 404 });
      }
    });

    it("归档项目的成员列表返 410 project_archived", async () => {
      const result = await rejection(() =>
        listActiveMembers(archived.ownerId, archived.projectId, { executor: database().db }),
      );
      expect(result).toEqual({ code: ERROR_CODES.project_archived, status: 410 });
    });
  });

  describe("MR 详情", () => {
    const deps = () => ({ executor: database().db });

    it("主编 / 作者 / 审稿人 / 协作者分别拿到 owner / author / assignee / collaborator", async () => {
      const detailFor = (actorId: string | null) =>
        getMrDetail(actorId, scenario.projectId, scenario.mrInReview, deps());

      const owner = await detailFor(scenario.ownerId);
      expect(owner.viewer_relation).toBe("owner");
      expect(owner.viewer_relations).toEqual(["owner"]);
      expect(owner.main_revision_token).toBe(`${prefix}-main-token`);
      expect(owner.author_id).toBe(scenario.authorId);
      expect(owner.assignee_id).toBe(scenario.reviewerId);
      expect(owner.status).toBe("in_review_awaiting_reviewer");
      expect(owner.round_number).toBe(1);
      expect(owner.self_review).toBe(false);
      expect(owner.close_reason).toBeNull();

      const author = await detailFor(scenario.authorId);
      expect(author.viewer_relation).toBe("author");
      expect(author.viewer_relations).toEqual(["author"]);
      expect(author.main_revision_token).toBe(`${prefix}-main-token`);
      // 01 §5 第 16 行：作者只看到自己 MR 上的审稿人 + 主编，发起人不回显。
      expect(author.author_id).toBeNull();
      expect(author.assignee_id).toBe(scenario.reviewerId);

      const reviewer = await detailFor(scenario.reviewerId);
      expect(reviewer.viewer_relation).toBe("assignee");
      expect(reviewer.viewer_relations).toEqual(["assignee"]);
      expect(reviewer.main_revision_token).toBe(`${prefix}-main-token`);
      expect(reviewer.author_id).toBe(scenario.authorId);
      expect(reviewer.assignee_id).toBe(scenario.reviewerId);

      const collaborator = await detailFor(scenario.collaboratorId);
      expect(collaborator.viewer_relation).toBe("collaborator");
      expect(collaborator.viewer_relations).toEqual(["collaborator"]);
      expect(collaborator.main_revision_token).toBe(`${prefix}-main-token`);
      expect(collaborator.author_id).toBeNull();
      expect(collaborator.assignee_id).toBeNull();
    });

    it("叠加身份返回全部关系且首项等于 viewer_relation（03 §3 优先级）", async () => {
      const deps = () => ({ executor: database().db });

      const assigneeOwner = await getMrDetail(
        stackedReviewerOwnerId,
        stacked.projectId,
        stackedAssigneeMrId,
        deps(),
      );
      expect(assigneeOwner.main_revision_token).toBe(`${stackedPrefix}-main-token`);
      expect(assigneeOwner.viewer_relation).toBe("assignee");
      expect(assigneeOwner.viewer_relations).toEqual(["assignee", "owner"]);
      expect(assigneeOwner.viewer_relations[0]).toBe(assigneeOwner.viewer_relation);

      const authorOwner = await getMrDetail(
        stackedAuthorOwnerId,
        stacked.projectId,
        stackedAuthorMrId,
        deps(),
      );
      expect(authorOwner.main_revision_token).toBe(`${stackedPrefix}-main-token`);
      expect(authorOwner.viewer_relation).toBe("author");
      expect(authorOwner.viewer_relations).toEqual(["author", "owner"]);
      expect(authorOwner.viewer_relations[0]).toBe(authorOwner.viewer_relation);
    });

    it("与 MR 无关的成员 / 非成员 / 已移除成员 / 未登录一律 404", async () => {
      for (const actorId of [
        scenario.otherAuthorId,
        scenario.outsiderId,
        scenario.removedId,
        null,
      ]) {
        const result = await rejection(() =>
          getMrDetail(actorId, scenario.projectId, scenario.mrInReview, deps()),
        );
        expect(result).toEqual({ code: ERROR_CODES.not_found, status: 404 });
      }
    });

    it("跨项目 ID 与不存在的 MR 都返 404", async () => {
      const wrongProject = await rejection(() =>
        getMrDetail(scenario.authorId, `${prefix}-other-project`, scenario.mrInReview, deps()),
      );
      expect(wrongProject).toEqual({ code: ERROR_CODES.not_found, status: 404 });

      const wrongMr = await rejection(() =>
        getMrDetail(scenario.authorId, scenario.projectId, `${prefix}-missing-mr`, deps()),
      );
      expect(wrongMr).toEqual({ code: ERROR_CODES.not_found, status: 404 });
    });

    it("归档项目的 MR 详情与 MR 列表都返 410 project_archived", async () => {
      const detail = await rejection(() =>
        getMrDetail(archived.ownerId, archived.projectId, archived.mrPending, {
          executor: database().db,
        }),
      );
      expect(detail).toEqual({ code: ERROR_CODES.project_archived, status: 410 });

      const list = await rejection(() =>
        listMergeRequests(archived.ownerId, archived.projectId, {}, { executor: database().db }),
      );
      expect(list).toEqual({ code: ERROR_CODES.project_archived, status: 410 });
    });

    it("归档项目：未登录 / 已登录非成员 / 已移除成员访问 MR 一律 404 not_found", async () => {
      for (const actorId of [null, archived.outsiderId, archived.removedId]) {
        const result = await rejection(() =>
          getMrDetail(actorId, archived.projectId, archived.mrPending, { executor: database().db }),
        );
        expect(result).toEqual({ code: ERROR_CODES.not_found, status: 404 });
      }
    });

    it("归档项目：有效成员访问非可读资源返 410 project_archived", async () => {
      for (const actorId of [archived.ownerId, archived.authorId]) {
        const result = await rejection(() =>
          getMrDetail(actorId, archived.projectId, archived.mrPending, { executor: database().db }),
        );
        expect(result).toEqual({ code: ERROR_CODES.project_archived, status: 410 });
      }
    });
  });

  describe("我的项目", () => {
    it("返回自己参与的项目与角色，归档项目为只读条目", async () => {
      const deps = { executor: database().db };

      const author = await listMyProjects(scenario.authorId, deps);
      expect(author.total).toBe(1);
      expect(author.items).toEqual([
        {
          project_id: scenario.projectId,
          slug: scenario.slug,
          name: scenario.name,
          roles: ["AUTHOR"],
          archived: false,
          read_only: false,
        },
      ]);

      const ownerOfArchived = await listMyProjects(archived.ownerId, deps);
      expect(ownerOfArchived.total).toBe(1);
      expect(ownerOfArchived.items[0]?.archived).toBe(true);
      expect(ownerOfArchived.items[0]?.read_only).toBe(true);
      expect(ownerOfArchived.items[0]?.roles).toEqual(["OWNER"]);
    });

    it("非成员看到空列表，而不是错误", async () => {
      const outsider = await listMyProjects(scenario.outsiderId, { executor: database().db });
      expect(outsider).toEqual({ items: [], total: 0 });
    });

    it("已移除成员的项目从「我的项目」消失（01 §5.2）", async () => {
      const removed = await listMyProjects(scenario.removedId, { executor: database().db });
      expect(removed.total).toBe(0);
    });

    it("未登录返 401 unauthenticated（02 §11 入口层）", async () => {
      const result = await rejection(() => listMyProjects(null, { executor: database().db }));
      expect(result).toEqual({ code: ERROR_CODES.unauthenticated, status: 401 });
    });

    it("单人项目的唯一成员按 OWNER + AUTHOR 求值（01 §3 单人特例）", async () => {
      const result = await listMyProjects(solo.userId, { executor: database().db });
      expect(result.total).toBe(1);
      expect(result.items[0]?.roles).toEqual(["OWNER", "AUTHOR"]);
    });
  });
});
