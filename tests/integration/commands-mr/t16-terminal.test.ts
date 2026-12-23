import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { ErrorCodes, Event, Status } from "@server/domain";
import {
  addCollaborator,
  assignMr,
  closeMr,
  reassignMr,
  rejectAssignment,
  removeCollaborator,
  requestChanges,
  resubmitMr,
  returnMr,
  unassignMr,
  withdrawMr,
} from "@server/services/commands/mr";

import {
  acquireSerializationLock,
  connectTestDatabase,
  probeDatabase,
  reportSkip,
} from "../support/database";
import {
  cleanupCommandPrefix,
  createPrefix,
  makeDeps,
  mrRow,
  notificationRecipients,
  projectNotifications,
  projectOutboxRows,
  roundRows,
  seedMr,
  seedNotificationRow,
  seedScenario,
  visibleEventTypes,
} from "./support/harness";
import { createInReviewMr, mustOk } from "./support/flow";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("MR 命令：退回 T16 与终态无出边", () => {
  const prefix = createPrefix("t16-terminal");
  let handle: DatabaseHandle | undefined;
  let release: (() => Promise<void>) | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    release = await acquireSerializationLock(handle);
    await cleanupCommandPrefix(handle.db, prefix);
  }, 30_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupCommandPrefix(handle.db, prefix);
      await release?.();
      await handle.pool.end();
    }
  }, 30_000);

  it("T16：主编退回已通过 MR，轮次 +1、作废旧轮次、通知仅到发起人", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t16`);
    const deps = makeDeps(db);
    const mrId = await seedMr(db, {
      id: `${scenario.prefix}-mr-approved`,
      projectId: scenario.projectId,
      authorId: scenario.authorId,
      branchId: scenario.branchId,
      status: Status.ApprovedPendingMerge,
      assigneeId: scenario.reviewerId,
      approvedBaseToken: scenario.initialMainToken,
    });
    await seedNotificationRow(db, {
      id: `${scenario.prefix}-approved-notification`,
      userId: scenario.ownerId,
      projectId: scenario.projectId,
      eventType: Event.Approved,
      resourceId: mrId,
    });
    expect(await visibleEventTypes(db, scenario.ownerId, scenario.projectId)).toContain(
      Event.Approved,
    );

    const result = await returnMr(scenario.ownerId, scenario.projectId, mrId, {}, deps);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.InReviewAwaitingReviewer);
    expect(result.roundNumber).toBe(2);
    expect(result.approvedBaseToken).toBeNull();
    expect(result.assigneeId).toBe(scenario.reviewerId);
    const rounds = await roundRows(db, mrId);
    expect(rounds.map((round) => round.roundNumber)).toEqual([1, 2]);
    expect(rounds[0]?.voidedAt).not.toBeNull();
    expect(rounds[0]?.voidedByEvent).toBe("T16");
    expect(rounds[1]?.voidedAt).toBeNull();
    expect(await visibleEventTypes(db, scenario.ownerId, scenario.projectId)).not.toContain(
      Event.Approved,
    );
    expect(await notificationRecipients(db, scenario.projectId, Event.ChangesRequested)).toEqual([
      scenario.authorId,
    ]);
    const outbox = await projectOutboxRows(db, scenario.projectId);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.payload.event_type).toBe(Event.ChangesRequested);
    expect(outbox[0]?.payload.user_id).toBe(scenario.authorId);
  });

  it("T16 也接受 approved_conflicted，并拒绝越状态 / 越权 / 缺 assignee", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t16-illegal`);
    const deps = makeDeps(db);
    const conflictedId = await seedMr(db, {
      id: `${scenario.prefix}-mr-conflicted`,
      projectId: scenario.projectId,
      authorId: scenario.authorId,
      branchId: scenario.branchId,
      status: Status.ApprovedConflicted,
      assigneeId: scenario.reviewerId,
      approvedBaseToken: scenario.initialMainToken,
    });
    const conflicted = await returnMr(scenario.ownerId, scenario.projectId, conflictedId, {}, deps);
    expect(conflicted.ok && conflicted.status).toBe(Status.InReviewAwaitingReviewer);
    expect(conflicted.ok && conflicted.roundNumber).toBe(2);

    const noAssigneeId = await seedMr(db, {
      id: `${scenario.prefix}-mr-no-assignee`,
      projectId: scenario.projectId,
      authorId: scenario.authorId,
      branchId: scenario.branchId,
      status: Status.ApprovedPendingMerge,
      assigneeId: null,
    });
    expect(await returnMr(scenario.ownerId, scenario.projectId, noAssigneeId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.InvalidTransition,
      status: Status.ApprovedPendingMerge,
    });

    const inReviewId = await createInReviewMr(db, scenario, deps);
    expect(await returnMr(scenario.ownerId, scenario.projectId, inReviewId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.InvalidTransition,
      status: Status.InReviewAwaitingReviewer,
    });
    expect(await returnMr(scenario.authorId, scenario.projectId, conflictedId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.Forbidden,
    });
  });

  it("终态无出边：closed 与 merged 上所有本批迁移都返回 invalid_transition 且无新通知", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-terminal`);
    const deps = makeDeps(db);
    const closedId = await createInReviewMr(db, scenario, deps);
    await mustOk(closeMr(scenario.ownerId, scenario.projectId, closedId, {}, deps));
    const notificationsBefore = (await projectNotifications(db, scenario.projectId)).length;
    const outboxBefore = (await projectOutboxRows(db, scenario.projectId)).length;

    const closedAttempts: Promise<unknown>[] = [
      assignMr(
        scenario.ownerId,
        scenario.projectId,
        closedId,
        { assigneeCandidateId: scenario.reviewer2Id },
        deps,
      ),
      rejectAssignment(scenario.ownerId, scenario.projectId, closedId, {}, deps),
      requestChanges(scenario.ownerId, scenario.projectId, closedId, {}, deps),
      resubmitMr(scenario.authorId, scenario.projectId, closedId, {}, deps),
      closeMr(scenario.ownerId, scenario.projectId, closedId, {}, deps),
      withdrawMr(scenario.authorId, scenario.projectId, closedId, {}, deps),
      unassignMr(scenario.ownerId, scenario.projectId, closedId, {}, deps),
      reassignMr(
        scenario.ownerId,
        scenario.projectId,
        closedId,
        { assigneeCandidateId: scenario.reviewer2Id },
        deps,
      ),
      returnMr(scenario.ownerId, scenario.projectId, closedId, {}, deps),
      addCollaborator(
        scenario.authorId,
        scenario.projectId,
        closedId,
        { targetUserId: scenario.authorPeerId },
        deps,
      ),
      removeCollaborator(
        scenario.authorId,
        scenario.projectId,
        closedId,
        { targetUserId: scenario.reviewerId },
        deps,
      ),
    ];
    for (const attempt of closedAttempts) {
      expect(await attempt).toEqual({
        ok: false,
        code: ErrorCodes.InvalidTransition,
        status: Status.Closed,
      });
    }
    expect((await mrRow(db, closedId))?.status).toBe(Status.Closed);
    expect((await projectNotifications(db, scenario.projectId)).length).toBe(notificationsBefore);
    expect((await projectOutboxRows(db, scenario.projectId)).length).toBe(outboxBefore);

    const mergedId = await seedMr(db, {
      id: `${scenario.prefix}-mr-merged`,
      projectId: scenario.projectId,
      authorId: scenario.authorId,
      branchId: scenario.branchId,
      status: Status.Merged,
      assigneeId: scenario.reviewerId,
    });
    const mergedAttempts: Promise<unknown>[] = [
      assignMr(
        scenario.ownerId,
        scenario.projectId,
        mergedId,
        { assigneeCandidateId: scenario.reviewer2Id },
        deps,
      ),
      rejectAssignment(scenario.reviewerId, scenario.projectId, mergedId, {}, deps),
      requestChanges(scenario.reviewerId, scenario.projectId, mergedId, {}, deps),
      resubmitMr(scenario.authorId, scenario.projectId, mergedId, {}, deps),
      closeMr(scenario.ownerId, scenario.projectId, mergedId, {}, deps),
      withdrawMr(scenario.authorId, scenario.projectId, mergedId, {}, deps),
      unassignMr(scenario.ownerId, scenario.projectId, mergedId, {}, deps),
      reassignMr(
        scenario.ownerId,
        scenario.projectId,
        mergedId,
        { assigneeCandidateId: scenario.reviewer2Id },
        deps,
      ),
      returnMr(scenario.ownerId, scenario.projectId, mergedId, {}, deps),
    ];
    for (const attempt of mergedAttempts) {
      expect(await attempt).toEqual({
        ok: false,
        code: ErrorCodes.InvalidTransition,
        status: Status.Merged,
      });
    }
    expect((await mrRow(db, mergedId))?.status).toBe(Status.Merged);
    expect((await projectNotifications(db, scenario.projectId)).length).toBe(notificationsBefore);
    expect((await projectOutboxRows(db, scenario.projectId)).length).toBe(outboxBefore);
  });
});
