/**
 * 成员移除与系统重算（02 §4、§8、§3 T16a/T17–T21）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { branches, comments, mergeRequestRounds } from "@db/schema";
import { CLOSE_REASON, EVENT_TYPE, MR_STATUS } from "@contracts/enums";
import { eq } from "drizzle-orm";

import { removeMember } from "@server/services/commands/membership";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  atSeconds,
  cleanupCommandPrefix,
  countOutbox,
  createCommandPrefix,
  findMrRow,
  listAllNotificationsForUser,
  listNotificationsByProject,
  seedBranch,
  seedComment,
  seedMr,
  seedProject,
  seedRound,
  type SeedProjectResult,
} from "./support/fixtures";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const STATUS_PENDING = MR_STATUS[0];
const STATUS_IN_REVIEW = MR_STATUS[1];
const STATUS_APPROVED = MR_STATUS[3];
const STATUS_APPROVED_SELF = MR_STATUS[5];
const STATUS_CLOSED = MR_STATUS[7];
const CLOSE_SYSTEM = CLOSE_REASON[2];
const EVENT_ASSIGNMENT_REJECTED = EVENT_TYPE[2];
const EVENT_CLOSED_BY_SYSTEM = EVENT_TYPE[10];
const EVENT_MEMBER_REMOVED = EVENT_TYPE[13];

suite("成员移除与系统重算", () => {
  const prefixes: string[] = [];
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  function nextPrefix(label: string): string {
    const prefix = createCommandPrefix(label);
    prefixes.push(prefix);
    return prefix;
  }

  async function seedBase(
    label: string,
    options: Parameters<typeof seedProject>[2] = {},
  ): Promise<SeedProjectResult> {
    const prefix = nextPrefix(label);
    const fixture = await seedProject(database().db, prefix, options);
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

  it("移除发起人：未结 MR 全部 T17 关闭，分支置 abandoned_mark，历史评论保留，主编聚合 1 条 + 当事人账号级 1 条", async () => {
    const fixture = await seedBase("remove-author", { includeReviewer: true });
    const branchId = `${fixture.prefix}-branch`;
    const mrPending = `${fixture.prefix}-mr-pending`;
    const mrInReview = `${fixture.prefix}-mr-inreview`;
    await seedMr(database().db, {
      id: mrPending,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId,
      status: STATUS_PENDING,
      createdAt: atSeconds(10),
    });
    await seedMr(database().db, {
      id: mrInReview,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId,
      assigneeId: fixture.reviewerId,
      status: STATUS_IN_REVIEW,
      createdAt: atSeconds(11),
    });
    const commentId = `${fixture.prefix}-comment`;
    await seedComment(database().db, {
      id: commentId,
      mrId: mrInReview,
      authorId: fixture.authorId,
      roundNumber: 1,
      body: "历史评论应保留",
    });

    const opId = `${fixture.prefix}-op-remove`;
    const result = await removeMember(
      fixture.ownerId,
      { projectId: fixture.projectId, targetUserId: fixture.authorId, opId },
      { db: database().db, now: new Date() },
    );

    expect(result.replayed).toBe(false);
    expect(result.transitions.map((item) => item.transition)).toEqual(["T17", "T17"]);
    for (const mrId of [mrPending, mrInReview]) {
      const row = await findMrRow(database().db, mrId);
      expect(row?.status).toBe(STATUS_CLOSED);
      expect(row?.closeReason).toBe(CLOSE_SYSTEM);
    }
    const branchRows = await database()
      .db.select({ abandonedMark: branches.abandonedMark })
      .from(branches)
      .where(eq(branches.id, branchId));
    expect(branchRows[0]?.abandonedMark).toBe(true);
    const commentRows = await database()
      .db.select({ id: comments.id })
      .from(comments)
      .where(eq(comments.id, commentId));
    expect(commentRows).toHaveLength(1);

    const ownerNotifications = await listNotificationsByProject(database().db, fixture.projectId);
    expect(ownerNotifications).toHaveLength(2);
    const closed = ownerNotifications.filter((row) => row.eventType === EVENT_CLOSED_BY_SYSTEM);
    const removedForOwner = ownerNotifications.filter(
      (row) => row.eventType === EVENT_MEMBER_REMOVED,
    );
    expect(closed).toHaveLength(1);
    expect(closed[0]?.userId).toBe(fixture.ownerId);
    expect(closed[0]?.permanent).toBe(true);
    expect(removedForOwner).toHaveLength(1);
    expect(removedForOwner[0]?.userId).toBe(fixture.ownerId);

    const removedUserNotifications = await listAllNotificationsForUser(
      database().db,
      fixture.authorId,
    );
    expect(removedUserNotifications).toHaveLength(1);
    expect(removedUserNotifications[0]?.eventType).toBe(EVENT_MEMBER_REMOVED);
    expect(removedUserNotifications[0]?.projectId).toBeNull();
    expect(removedUserNotifications[0]?.permanent).toBe(true);
    expect(await countOutbox(database().db, opId)).toBe(1);

    const replay = await removeMember(
      fixture.ownerId,
      { projectId: fixture.projectId, targetUserId: fixture.authorId, opId },
      { db: database().db, now: new Date() },
    );
    expect(replay.replayed).toBe(true);
    expect(await listNotificationsByProject(database().db, fixture.projectId)).toHaveLength(2);
    expect(await countOutbox(database().db, opId)).toBe(1);
  });

  it("移除审稿人（待我审）：T18 退回待指派，清 assignee_id 与锚点，轮次不变", async () => {
    const fixture = await seedBase("remove-reviewer");
    const branchId = `${fixture.prefix}-branch`;
    const mrId = `${fixture.prefix}-mr`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId,
      assigneeId: fixture.reviewerId,
      status: STATUS_IN_REVIEW,
    });

    const result = await removeMember(
      fixture.ownerId,
      {
        projectId: fixture.projectId,
        targetUserId: fixture.reviewerId,
        opId: `${fixture.prefix}-op-remove-reviewer`,
      },
      { db: database().db, now: new Date() },
    );

    expect(result.transitions.map((item) => item.transition)).toEqual(["T18"]);
    const row = await findMrRow(database().db, mrId);
    expect(row?.status).toBe(STATUS_PENDING);
    expect(row?.assigneeId).toBeNull();
    expect(row?.roundNumber).toBe(1);
    expect(row?.approvedBaseToken).toBeNull();

    const projectNotifications = await listNotificationsByProject(database().db, fixture.projectId);
    const rejected = projectNotifications.filter(
      (item) => item.eventType === EVENT_ASSIGNMENT_REJECTED,
    );
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.userId).toBe(fixture.ownerId);
    expect(rejected[0]?.resourceType).toBe("merge_request");
    expect(rejected[0]?.resourceId).toBe(mrId);
    const memberRemoved = projectNotifications.filter(
      (item) => item.eventType === EVENT_MEMBER_REMOVED,
    );
    expect(memberRemoved).toHaveLength(1);
    expect(memberRemoved[0]?.userId).toBe(fixture.ownerId);

    const accountRows = await listAllNotificationsForUser(database().db, fixture.reviewerId);
    expect(accountRows).toHaveLength(1);
    expect(accountRows[0]?.projectId).toBeNull();
  });

  it("移除审稿人（已通过态）：T18 轮次 +1 并作废原轮次", async () => {
    const fixture = await seedBase("remove-reviewer-approved");
    const branchId = `${fixture.prefix}-branch`;
    const mrId = `${fixture.prefix}-mr-approved`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId,
      assigneeId: fixture.reviewerId,
      status: STATUS_APPROVED,
      roundNumber: 2,
      approvedBaseToken: fixture.mainToken,
    });
    await seedRound(database().db, {
      id: `${fixture.prefix}-round-2`,
      mrId,
      roundNumber: 2,
    });

    await removeMember(
      fixture.ownerId,
      {
        projectId: fixture.projectId,
        targetUserId: fixture.reviewerId,
        opId: `${fixture.prefix}-op-approved`,
      },
      { db: database().db, now: new Date() },
    );

    const row = await findMrRow(database().db, mrId);
    expect(row?.status).toBe(STATUS_PENDING);
    expect(row?.roundNumber).toBe(3);
    expect(row?.approvedBaseToken).toBeNull();
    const rounds = await database()
      .db.select({
        roundNumber: mergeRequestRounds.roundNumber,
        voidedAt: mergeRequestRounds.voidedAt,
        voidedByEvent: mergeRequestRounds.voidedByEvent,
      })
      .from(mergeRequestRounds)
      .where(eq(mergeRequestRounds.mrId, mrId));
    const roundTwo = rounds.find((round) => round.roundNumber === 2);
    expect(roundTwo?.voidedAt).not.toBeNull();
    expect(roundTwo?.voidedByEvent).toBe("T18");
    expect(rounds.some((round) => round.roundNumber === 3)).toBe(true);
  });

  it("成员降为 1：先 T18 再 T19，结果 approved_self 而不是待指派", async () => {
    const fixture = await seedBase("self-review-recompute", {
      includeAuthor: false,
    });
    const branchId = `${fixture.prefix}-branch`;
    const mrId = `${fixture.prefix}-mr-solo`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.ownerId,
      branchId,
      assigneeId: fixture.reviewerId,
      status: STATUS_IN_REVIEW,
    });

    const result = await removeMember(
      fixture.ownerId,
      {
        projectId: fixture.projectId,
        targetUserId: fixture.reviewerId,
        opId: `${fixture.prefix}-op-solo`,
      },
      { db: database().db, now: new Date() },
    );

    expect(result.transitions.map((item) => item.transition)).toEqual(["T18", "T19"]);
    const row = await findMrRow(database().db, mrId);
    expect(row?.status).toBe(STATUS_APPROVED_SELF);
    expect(row?.assigneeId).toBeNull();
    expect(row?.approvedBaseToken).toBe(fixture.mainToken);
    expect(row?.roundNumber).toBe(1);
  });

  it("成员降为 1 且多条未结 MR：最早一条 approved_self，其余 T17 关闭为 system_closed", async () => {
    const fixture = await seedBase("t21-sweep", { includeReviewer: false });
    const branchId = `${fixture.prefix}-branch`;
    const early = `${fixture.prefix}-mr-early`;
    const late = `${fixture.prefix}-mr-late`;
    await seedMr(database().db, {
      id: early,
      projectId: fixture.projectId,
      authorId: fixture.ownerId,
      branchId,
      status: STATUS_PENDING,
      createdAt: atSeconds(10),
    });
    await seedMr(database().db, {
      id: late,
      projectId: fixture.projectId,
      authorId: fixture.ownerId,
      branchId,
      status: STATUS_PENDING,
      createdAt: atSeconds(20),
    });

    const result = await removeMember(
      fixture.ownerId,
      {
        projectId: fixture.projectId,
        targetUserId: fixture.authorId,
        opId: `${fixture.prefix}-op-t21`,
      },
      { db: database().db, now: new Date() },
    );

    expect(result.transitions.map((item) => item.transition)).toEqual(["T21", "T21"]);
    expect((await findMrRow(database().db, early))?.status).toBe(STATUS_APPROVED_SELF);
    const lateRow = await findMrRow(database().db, late);
    expect(lateRow?.status).toBe(STATUS_CLOSED);
    expect(lateRow?.closeReason).toBe(CLOSE_SYSTEM);
  });
});
