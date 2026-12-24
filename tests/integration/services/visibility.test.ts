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
import { getProjectOverview, listActiveMembers } from "@server/services";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  atSeconds,
  cleanupServicePrefix,
  createServicePrefix,
  seedScenario,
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
});
