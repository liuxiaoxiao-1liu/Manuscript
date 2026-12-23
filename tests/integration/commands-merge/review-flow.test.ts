import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { ErrorCodes, Event, Status } from "@server/domain";
import { approveMr, reconcileApproved, resolveConflict } from "@server/services/commands/mr";
import type { MrCommandDeps } from "@server/services/commands/mr";

import {
  acquireSerializationLock,
  connectTestDatabase,
  probeDatabase,
  reportSkip,
} from "../support/database";
import {
  acquireContentSerializationLock,
  activeEntry,
  allocateParagraphs,
  cleanupMergePrefix,
  createMergePrefix,
  mrRow,
  notificationRecipients,
  projectNotifications,
  projectOutboxRows,
  roundRows,
  seedBranchCommit,
  seedMainRevision,
  seedMergeMr,
  seedMergeScenario,
  seedRoundWithGap,
  snapshotOf,
  TEST_NOW,
} from "./support";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("合并链路审阅段：T7 通过、T8 系统复算、T9 解决冲突", () => {
  const prefix = createMergePrefix("review");
  let handle: DatabaseHandle | undefined;
  let releaseContent: (() => Promise<void>) | undefined;
  let releasePrefix: (() => Promise<void>) | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    releaseContent = await acquireContentSerializationLock(handle);
    releasePrefix = await acquireSerializationLock(handle);
    await cleanupMergePrefix(handle, prefix);
  }, 30_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupMergePrefix(handle, prefix);
      await releasePrefix?.();
      await releaseContent?.();
      await handle.pool.end();
    }
  }, 30_000);

  async function seedInReviewWithBase(
    sub: string,
    options: { readonly advanceMain?: boolean } = {},
  ): Promise<{
    readonly scenario: Awaited<ReturnType<typeof seedMergeScenario>>;
    readonly mrId: string;
    readonly token1: string;
    readonly token2: string;
  }> {
    const db = database().db;
    const scenario = await seedMergeScenario(db, sub);
    const [p1, p2] = await allocateParagraphs(db, scenario.projectId, 2);
    if (p1 === undefined || p2 === undefined) {
      throw new Error("段落 ID 分配失败");
    }
    const token1 = `${sub}-token-1`;
    const token2 = `${sub}-token-2`;
    await seedMainRevision(db, {
      projectId: scenario.projectId,
      seq: 1,
      token: token1,
      snapshot: snapshotOf([activeEntry(p1, 0, "基线一"), activeEntry(p2, 1, "基线二")]),
    });
    const commitId = `${sub}-commit-1`;
    await seedBranchCommit(db, {
      projectId: scenario.projectId,
      branchId: scenario.branchId,
      commitId,
      seq: 1,
      snapshot: snapshotOf([activeEntry(p1, 0, "分支一"), activeEntry(p2, 1, "基线二")]),
    });
    if (options.advanceMain === true) {
      await seedMainRevision(db, {
        projectId: scenario.projectId,
        seq: 2,
        token: token2,
        snapshot: snapshotOf([activeEntry(p1, 0, "主干一"), activeEntry(p2, 1, "基线二")]),
      });
    }
    const mrId = `${sub}-mr`;
    await seedMergeMr(db, {
      id: mrId,
      projectId: scenario.projectId,
      authorId: scenario.authorId,
      branchId: scenario.branchId,
      status: Status.InReviewAwaitingReviewer,
      roundNumber: 1,
      assigneeId: scenario.reviewerId,
      baseRevisionInternal: "1",
      headRevisionInternal: commitId,
    });
    return { scenario, mrId, token1, token2 };
  }

  it("T7 无交集：approved_pending_merge、写锚点、approved 通知到主编", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const { scenario, mrId, token1 } = await seedInReviewWithBase(`${prefix}-t7-ok`);

    expect(await approveMr(scenario.ownerId, scenario.projectId, mrId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.Forbidden,
    });

    const result = await approveMr(scenario.reviewerId, scenario.projectId, mrId, {}, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.ApprovedPendingMerge);
    expect(result.approvedBaseToken).toBe(token1);
    expect(result.roundNumber).toBe(1);
    expect(result.assigneeId).toBe(scenario.reviewerId);
    expect(result.wasSelfReview).toBe(false);

    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.ApprovedPendingMerge);
    expect(row?.approvedBaseToken).toBe(token1);
    expect(await notificationRecipients(db, scenario.projectId, Event.Approved)).toEqual([
      scenario.ownerId,
    ]);
    expect(await notificationRecipients(db, scenario.projectId, Event.ConflictDetected)).toEqual(
      [],
    );
    const notifications = await projectNotifications(db, scenario.projectId);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.eventType).toBe(Event.Approved);
    expect(notifications[0]?.resourceId).toBe(mrId);
    expect(notifications[0]?.permanent).toBe(false);
    const outbox = await projectOutboxRows(db, scenario.projectId);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.payload.event_type).toBe(Event.Approved);
    expect(outbox[0]?.payload.user_id).toBe(scenario.ownerId);
  });

  it("T7 有交集：直接 approved_conflicted，conflict_detected 通知主编与发起人", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const { scenario, mrId, token2 } = await seedInReviewWithBase(`${prefix}-t7-conflict`, {
      advanceMain: true,
    });

    const result = await approveMr(scenario.reviewerId, scenario.projectId, mrId, {}, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.ApprovedConflicted);
    expect(result.approvedBaseToken).toBe(token2);
    expect(result.roundNumber).toBe(1);

    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.ApprovedConflicted);
    expect(row?.approvedBaseToken).toBe(token2);
    expect(await notificationRecipients(db, scenario.projectId, Event.Approved)).toEqual([]);
    expect(await notificationRecipients(db, scenario.projectId, Event.ConflictDetected)).toEqual(
      [scenario.authorId, scenario.ownerId].sort(),
    );
    const notifications = await projectNotifications(db, scenario.projectId);
    expect(notifications).toHaveLength(2);
    expect(notifications.every((item) => item.eventType === Event.ConflictDetected)).toBe(true);
    expect(notifications.every((item) => item.permanent === false)).toBe(true);
    const outbox = await projectOutboxRows(db, scenario.projectId);
    expect(outbox).toHaveLength(2);
    expect(outbox.every((item) => item.payload.event_type === Event.ConflictDetected)).toBe(true);
  });

  it("T8 有交集：迁 approved_conflicted 并通知主编与发起人", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const sub = `${prefix}-t8-conflict`;
    const scenario = await seedMergeScenario(db, sub);
    const [p1, p2] = await allocateParagraphs(db, scenario.projectId, 2);
    if (p1 === undefined || p2 === undefined) {
      throw new Error("段落 ID 分配失败");
    }
    const token1 = `${sub}-token-1`;
    const token2 = `${sub}-token-2`;
    await seedMainRevision(db, {
      projectId: scenario.projectId,
      seq: 1,
      token: token1,
      snapshot: snapshotOf([activeEntry(p1, 0, "基线一"), activeEntry(p2, 1, "基线二")]),
    });
    const commitId = `${sub}-commit-1`;
    await seedBranchCommit(db, {
      projectId: scenario.projectId,
      branchId: scenario.branchId,
      commitId,
      seq: 1,
      snapshot: snapshotOf([activeEntry(p1, 0, "分支一"), activeEntry(p2, 1, "基线二")]),
    });
    const mrId = `${sub}-mr`;
    await seedMergeMr(db, {
      id: mrId,
      projectId: scenario.projectId,
      authorId: scenario.authorId,
      branchId: scenario.branchId,
      status: Status.ApprovedPendingMerge,
      roundNumber: 1,
      assigneeId: scenario.reviewerId,
      approvedBaseToken: token1,
    });
    await seedMainRevision(db, {
      projectId: scenario.projectId,
      seq: 2,
      token: token2,
      snapshot: snapshotOf([activeEntry(p1, 0, "主干一"), activeEntry(p2, 1, "基线二")]),
    });

    const result = await reconcileApproved(scenario.projectId, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.results).toEqual([
      {
        mrId,
        status: Status.ApprovedConflicted,
        roundNumber: 1,
        approvedBaseToken: token1,
        conflict: true,
      },
    ]);
    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.ApprovedConflicted);
    expect(row?.roundNumber).toBe(1);
    expect(row?.approvedBaseToken).toBe(token1);
    expect(await notificationRecipients(db, scenario.projectId, Event.ConflictDetected)).toEqual(
      [scenario.authorId, scenario.ownerId].sort(),
    );
    expect((await projectOutboxRows(db, scenario.projectId)).length).toBe(2);
  });

  it("T8 无交集：只刷锚点，状态与轮次不变且不通知；锚点已跟上的不重复处理", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const sub = `${prefix}-t8-advance`;
    const scenario = await seedMergeScenario(db, sub);
    const [p1, p2] = await allocateParagraphs(db, scenario.projectId, 2);
    if (p1 === undefined || p2 === undefined) {
      throw new Error("段落 ID 分配失败");
    }
    const token1 = `${sub}-token-1`;
    const token2 = `${sub}-token-2`;
    await seedMainRevision(db, {
      projectId: scenario.projectId,
      seq: 1,
      token: token1,
      snapshot: snapshotOf([activeEntry(p1, 0, "基线一"), activeEntry(p2, 1, "基线二")]),
    });
    const commitId = `${sub}-commit-1`;
    await seedBranchCommit(db, {
      projectId: scenario.projectId,
      branchId: scenario.branchId,
      commitId,
      seq: 1,
      snapshot: snapshotOf([activeEntry(p1, 0, "分支一"), activeEntry(p2, 1, "基线二")]),
    });
    const mrId = `${sub}-mr`;
    await seedMergeMr(db, {
      id: mrId,
      projectId: scenario.projectId,
      authorId: scenario.authorId,
      branchId: scenario.branchId,
      status: Status.ApprovedPendingMerge,
      roundNumber: 2,
      assigneeId: scenario.reviewerId,
      approvedBaseToken: token1,
    });
    await seedMainRevision(db, {
      projectId: scenario.projectId,
      seq: 2,
      token: token2,
      snapshot: snapshotOf([activeEntry(p1, 0, "基线一"), activeEntry(p2, 1, "主干改二")]),
    });

    const result = await reconcileApproved(scenario.projectId, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.results).toEqual([
      {
        mrId,
        status: Status.ApprovedPendingMerge,
        roundNumber: 2,
        approvedBaseToken: token2,
        conflict: false,
      },
    ]);
    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.ApprovedPendingMerge);
    expect(row?.roundNumber).toBe(2);
    expect(row?.approvedBaseToken).toBe(token2);
    expect(await projectNotifications(db, scenario.projectId)).toEqual([]);
    expect(await projectOutboxRows(db, scenario.projectId)).toEqual([]);

    const again = await reconcileApproved(scenario.projectId, deps);
    expect(again).toEqual({ ok: true, results: [] });
  });

  it("T9：仅发起人可解决冲突，轮次 +1、旧轮次 voided_by_event=T9、清锚点", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const sub = `${prefix}-t9`;
    const scenario = await seedMergeScenario(db, sub);
    const mrId = `${sub}-mr`;
    await seedMergeMr(db, {
      id: mrId,
      projectId: scenario.projectId,
      authorId: scenario.authorId,
      branchId: scenario.branchId,
      status: Status.ApprovedConflicted,
      roundNumber: 2,
      assigneeId: scenario.reviewerId,
      approvedBaseToken: `${sub}-token-1`,
    });
    await seedRoundWithGap(db, {
      id: `${mrId}-round-1`,
      mrId,
      roundNumber: 1,
    });

    expect(await resolveConflict(scenario.reviewerId, scenario.projectId, mrId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.Forbidden,
    });

    const result = await resolveConflict(scenario.authorId, scenario.projectId, mrId, {}, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.InReviewAwaitingReviewer);
    expect(result.roundNumber).toBe(3);
    expect(result.approvedBaseToken).toBeNull();
    expect(result.assigneeId).toBe(scenario.reviewerId);

    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.InReviewAwaitingReviewer);
    expect(row?.roundNumber).toBe(3);
    expect(row?.approvedBaseToken).toBeNull();
    const rounds = await roundRows(db, mrId);
    expect(rounds.map((item) => item.roundNumber)).toEqual([1, 2, 3]);
    const voided = rounds.find((item) => item.roundNumber === 2);
    expect(voided?.voidedAt).not.toBeNull();
    expect(voided?.voidedByEvent).toBe("T9");
    const nextRound = rounds.find((item) => item.roundNumber === 3);
    expect(nextRound?.voidedAt).toBeNull();
    expect(await notificationRecipients(db, scenario.projectId, Event.Resubmitted)).toEqual([
      scenario.reviewerId,
    ]);
    const outbox = await projectOutboxRows(db, scenario.projectId);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.payload.event_type).toBe(Event.Resubmitted);
    expect(outbox[0]?.payload.user_id).toBe(scenario.reviewerId);
  });
});
