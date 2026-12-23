/**
 * T20 所有权交接（02 §3 T20、02 §6）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import {
  memberRemovalEvents,
  mergeRequestCollaborators,
  mergeRequestRounds,
  notifications,
  projects,
} from "@db/schema";
import { EVENT_TYPE, MR_STATUS } from "@contracts/enums";
import { eq } from "drizzle-orm";

import { checkInvariants } from "@server/domain";
import { HttpBoundaryError, errorHttpStatus } from "@server/http";
import { OWNER_ROLE, clearMemberRemovalMark } from "@server/repositories";
import { listNotifications } from "@server/services";
import { transferOwnership } from "@server/services/commands/membership";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import { loadSnapshots } from "../commands-mr/support/harness";
import {
  atSeconds,
  cleanupCommandPrefix,
  countOutbox,
  createCommandPrefix,
  findMrRow,
  listActiveRolesForUser,
  listNotificationsByProject,
  seedBranch,
  seedCollaborator,
  seedMr,
  seedProject,
  seedRound,
  type SeedProjectResult,
} from "./support/fixtures";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const STATUS_PENDING = MR_STATUS[0];
const STATUS_IN_REVIEW = MR_STATUS[1];
const STATUS_APPROVED_PENDING_MERGE = MR_STATUS[3];
const EVENT_ASSIGNMENT_REJECTED = EVENT_TYPE[2];
const EVENT_OWNERSHIP_TRANSFERRED = EVENT_TYPE[14];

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

suite("T20 所有权交接", () => {
  const prefixes: string[] = [];
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  async function seed(label: string): Promise<SeedProjectResult> {
    const prefix = createCommandPrefix(label);
    prefixes.push(prefix);
    const fixture = await seedProject(database().db, prefix);
    await seedBranch(database().db, {
      id: `${prefix}-branch`,
      projectId: fixture.projectId,
      ownerId: fixture.authorId,
    });
    return fixture;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
  }, 30_000);

  afterAll(async () => {
    if (handle !== undefined) {
      for (const prefix of prefixes) {
        await cleanupCommandPrefix(handle.db, prefix);
      }
      await handle.pool.end();
    }
  }, 60_000);

  it("自交接 / 非成员 / 非主编分别被拒", async () => {
    const fixture = await seed("transfer-guards");
    const opId = `${fixture.prefix}-op-guard`;
    const deps = { db: database().db, now: atSeconds(100) };

    expect(
      await rejection(() =>
        transferOwnership(
          fixture.ownerId,
          { projectId: fixture.projectId, targetUserId: fixture.ownerId, opId },
          deps,
        ),
      ),
    ).toEqual({ code: "transfer_target_invalid", status: 400 });
    expect(
      await rejection(() =>
        transferOwnership(
          fixture.ownerId,
          { projectId: fixture.projectId, targetUserId: fixture.outsiderId, opId },
          deps,
        ),
      ),
    ).toEqual({ code: "transfer_target_invalid", status: 400 });
    expect(
      await rejection(() =>
        transferOwnership(
          fixture.authorId,
          { projectId: fixture.projectId, targetUserId: fixture.reviewerId, opId },
          deps,
        ),
      ),
    ).toEqual({ code: "forbidden", status: 403 });
  });

  it("合法交接：OWNER 转移、新主编协作者身份被移除、通知新旧主编与全体成员", async () => {
    const fixture = await seed("transfer-success");
    const branchId = `${fixture.prefix}-branch`;
    const mrId = `${fixture.prefix}-mr`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId,
      status: STATUS_PENDING,
    });
    await seedCollaborator(database().db, { mrId, userId: fixture.authorId });
    await seedCollaborator(database().db, { mrId, userId: fixture.reviewerId });

    const opId = `${fixture.prefix}-op-transfer`;
    const result = await transferOwnership(
      fixture.ownerId,
      { projectId: fixture.projectId, targetUserId: fixture.authorId, opId },
      { db: database().db, now: atSeconds(100) },
    );

    expect(result.replayed).toBe(false);
    expect(result.previousOwnerId).toBe(fixture.ownerId);
    expect(result.nextOwnerId).toBe(fixture.authorId);
    expect(result.removedCollaboratorRows).toBe(1);

    expect(
      await listActiveRolesForUser(database().db, {
        projectId: fixture.projectId,
        userId: fixture.ownerId,
      }),
    ).toEqual([]);
    expect(
      await listActiveRolesForUser(database().db, {
        projectId: fixture.projectId,
        userId: fixture.authorId,
      }),
    ).toEqual(["AUTHOR", "OWNER"]);

    const collaborators = await database()
      .db.select({ userId: mergeRequestCollaborators.userId })
      .from(mergeRequestCollaborators)
      .where(eq(mergeRequestCollaborators.mrId, mrId));
    expect(collaborators.map((row) => row.userId)).toEqual([fixture.reviewerId]);

    const mrRow = await findMrRow(database().db, mrId);
    expect(mrRow?.status).toBe(STATUS_PENDING);
    expect(mrRow?.status).not.toBe(MR_STATUS[7]);

    const notifications = await listNotificationsByProject(database().db, fixture.projectId);
    expect(notifications).toHaveLength(3);
    expect(notifications.every((row) => row.eventType === EVENT_OWNERSHIP_TRANSFERRED)).toBe(true);
    expect(notifications.every((row) => row.permanent)).toBe(true);
    expect(notifications.every((row) => row.resourceType === "project")).toBe(true);
    expect(notifications.map((row) => row.userId).sort()).toEqual(
      [fixture.ownerId, fixture.authorId, fixture.reviewerId].sort(),
    );
    expect(await countOutbox(database().db, opId)).toBe(1);

    const replay = await transferOwnership(
      fixture.ownerId,
      { projectId: fixture.projectId, targetUserId: fixture.authorId, opId },
      { db: database().db, now: atSeconds(120) },
    );
    expect(replay.replayed).toBe(true);
    expect(await listNotificationsByProject(database().db, fixture.projectId)).toHaveLength(3);
    expect(await countOutbox(database().db, opId)).toBe(1);
  });

  it("旧主编是被指派审稿人的未结 MR 按 T18 退回待指派，不变量 1 无违规，旧主编发起的 MR 不被关闭", async () => {
    const fixture = await seed("transfer-unassign");
    const db = database().db;
    const branchId = `${fixture.prefix}-branch`;
    const inReviewId = `${fixture.prefix}-mr-in-review`;
    const approvedId = `${fixture.prefix}-mr-approved`;
    const authoredId = `${fixture.prefix}-mr-authored`;
    await seedMr(db, {
      id: inReviewId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId,
      assigneeId: fixture.ownerId,
      status: STATUS_IN_REVIEW,
      roundNumber: 1,
      approvedBaseToken: fixture.mainToken,
    });
    await seedMr(db, {
      id: approvedId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId,
      assigneeId: fixture.ownerId,
      status: STATUS_APPROVED_PENDING_MERGE,
      roundNumber: 2,
      approvedBaseToken: fixture.mainToken,
    });
    await seedRound(db, {
      id: `${fixture.prefix}-round-2`,
      mrId: approvedId,
      roundNumber: 2,
    });
    await seedMr(db, {
      id: authoredId,
      projectId: fixture.projectId,
      authorId: fixture.ownerId,
      branchId,
      status: STATUS_PENDING,
    });

    const opId = `${fixture.prefix}-op-transfer-unassign`;
    const result = await transferOwnership(
      fixture.ownerId,
      { projectId: fixture.projectId, targetUserId: fixture.authorId, opId },
      { db, now: atSeconds(100) },
    );
    expect(result.replayed).toBe(false);
    expect(result.previousOwnerId).toBe(fixture.ownerId);
    expect(result.nextOwnerId).toBe(fixture.authorId);

    const inReviewRow = await findMrRow(db, inReviewId);
    expect(inReviewRow?.status).toBe(STATUS_PENDING);
    expect(inReviewRow?.assigneeId).toBeNull();
    expect(inReviewRow?.roundNumber).toBe(1);
    expect(inReviewRow?.approvedBaseToken).toBeNull();

    const approvedRow = await findMrRow(db, approvedId);
    expect(approvedRow?.status).toBe(STATUS_PENDING);
    expect(approvedRow?.assigneeId).toBeNull();
    expect(approvedRow?.roundNumber).toBe(3);
    expect(approvedRow?.approvedBaseToken).toBeNull();
    const rounds = await db
      .select({
        roundNumber: mergeRequestRounds.roundNumber,
        voidedAt: mergeRequestRounds.voidedAt,
        voidedByEvent: mergeRequestRounds.voidedByEvent,
      })
      .from(mergeRequestRounds)
      .where(eq(mergeRequestRounds.mrId, approvedId));
    const voidedRound = rounds.find((round) => round.roundNumber === 2);
    expect(voidedRound?.voidedAt).not.toBeNull();
    expect(voidedRound?.voidedByEvent).toBe("T18");
    expect(rounds.some((round) => round.roundNumber === 3 && round.voidedAt === null)).toBe(true);

    const authoredRow = await findMrRow(db, authoredId);
    expect(authoredRow?.status).toBe(STATUS_PENDING);
    expect(authoredRow?.closeReason).toBeNull();

    const notifications = await listNotificationsByProject(db, fixture.projectId);
    const rejected = notifications.filter((row) => row.eventType === EVENT_ASSIGNMENT_REJECTED);
    expect(rejected).toHaveLength(2);
    expect(
      rejected.every(
        (row) => row.userId === fixture.authorId && row.resourceType === "merge_request",
      ),
    ).toBe(true);
    expect(rejected.map((row) => row.resourceId).sort()).toEqual([inReviewId, approvedId].sort());
    const ownership = notifications.filter((row) => row.eventType === EVENT_OWNERSHIP_TRANSFERRED);
    expect(ownership).toHaveLength(3);

    const snapshots = await loadSnapshots(db, fixture.projectId);
    expect(checkInvariants(snapshots.project, snapshots.mrs)).toEqual([]);
  });

  it("交接写入旧主编解除事件：历史项目类通知隐藏，重新获得 OWNER 角色后不恢复", async () => {
    const fixture = await seed("transfer-removal-event");
    const db = database().db;
    const historicalId = `${fixture.prefix}-n-owner-history`;
    const transferNow = atSeconds(100);
    await db.insert(notifications).values({
      id: historicalId,
      userId: fixture.ownerId,
      projectId: fixture.projectId,
      eventType: EVENT_OWNERSHIP_TRANSFERRED,
      resourceType: "project",
      resourceId: fixture.projectId,
      occurredAt: atSeconds(10),
      read: false,
      permanent: true,
    });

    await transferOwnership(
      fixture.ownerId,
      {
        projectId: fixture.projectId,
        targetUserId: fixture.authorId,
        opId: `${fixture.prefix}-op-transfer-removal-event`,
      },
      { db, now: transferNow },
    );

    const events = await db
      .select({ userId: memberRemovalEvents.userId, removedAt: memberRemovalEvents.removedAt })
      .from(memberRemovalEvents)
      .where(eq(memberRemovalEvents.projectId, fixture.projectId));
    expect(events).toEqual([{ userId: fixture.ownerId, removedAt: transferNow }]);

    const afterTransfer = await listNotifications(
      fixture.ownerId,
      {},
      { executor: db, now: atSeconds(200) },
    );
    expect(afterTransfer.items.map((item) => item.notification_id)).not.toContain(historicalId);

    await db.transaction(async (transaction) => {
      await clearMemberRemovalMark(transaction, {
        projectId: fixture.projectId,
        userId: fixture.ownerId,
        role: OWNER_ROLE,
      });
    });
    const afterRejoin = await listNotifications(
      fixture.ownerId,
      {},
      { executor: db, now: atSeconds(200) },
    );
    expect(afterRejoin.items.map((item) => item.notification_id)).not.toContain(historicalId);

    const freshId = `${fixture.prefix}-n-owner-after-rejoin`;
    await db.insert(notifications).values({
      id: freshId,
      userId: fixture.ownerId,
      projectId: fixture.projectId,
      eventType: EVENT_OWNERSHIP_TRANSFERRED,
      resourceType: "project",
      resourceId: fixture.projectId,
      occurredAt: atSeconds(150),
      read: true,
      permanent: true,
    });
    const afterFresh = await listNotifications(
      fixture.ownerId,
      {},
      { executor: db, now: atSeconds(200) },
    );
    const ids = afterFresh.items.map((item) => item.notification_id);
    expect(ids).toContain(freshId);
    expect(ids).not.toContain(historicalId);
  });

  it("归档项目上的交接返回 410 project_archived", async () => {
    const fixture = await seed("transfer-archived");
    const archivedPrefix = fixture.prefix;
    await database()
      .db.update(projects)
      .set({ archivedAt: atSeconds(50) })
      .where(eq(projects.id, fixture.projectId));

    expect(
      await rejection(() =>
        transferOwnership(
          fixture.ownerId,
          {
            projectId: fixture.projectId,
            targetUserId: fixture.authorId,
            opId: `${archivedPrefix}-op-archived`,
          },
          { db: database().db, now: atSeconds(100) },
        ),
      ),
    ).toEqual({ code: "project_archived", status: 410 });
  });
});
