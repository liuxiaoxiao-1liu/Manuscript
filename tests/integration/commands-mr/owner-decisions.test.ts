import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { CloseReasons, ErrorCodes, Event, Status } from "@server/domain";
import { getMrDetail } from "@server/services";
import {
  addCollaborator,
  assignMr,
  closeMr,
  createMr,
  reassignMr,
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
  collaboratorIdsOf,
  createPrefix,
  makeDeps,
  mrRow,
  notificationRecipients,
  projectNotifications,
  projectOutboxRows,
  rejectionCode,
  seedScenario,
  visibleEventTypes,
} from "./support/harness";
import { createInReviewMr, createPendingMr, mustOk } from "./support/flow";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("MR 命令：裁决区与撤回转移（T12–T16）", () => {
  const prefix = createPrefix("owner-decisions");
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

  it("T12：主编关闭 MR 进入 closed + owner_closed，通知发起人与审稿人", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t12`);
    const deps = makeDeps(db);
    const mrId = await createInReviewMr(db, scenario, deps);
    const outboxBefore = (await projectOutboxRows(db, scenario.projectId)).length;

    const result = await closeMr(scenario.ownerId, scenario.projectId, mrId, {}, deps);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.Closed);
    expect(result.closeReason).toBe(CloseReasons.OwnerClosed);
    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.Closed);
    expect(row?.closeReason).toBe(CloseReasons.OwnerClosed);
    expect(await notificationRecipients(db, scenario.projectId, Event.ClosedByOwner)).toEqual(
      [scenario.authorId, scenario.reviewerId].sort(),
    );
    const rows = await projectNotifications(db, scenario.projectId);
    const closedRows = rows.filter((item) => item.eventType === Event.ClosedByOwner);
    expect(closedRows.every((item) => item.permanent)).toBe(true);
    // closed_by_owner 收件人为发起人 + 审稿人，每人一条 outbox（02 §6）。
    expect((await projectOutboxRows(db, scenario.projectId)).length).toBe(outboxBefore + 2);

    expect(await closeMr(scenario.ownerId, scenario.projectId, mrId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.InvalidTransition,
      status: Status.Closed,
    });
    expect(await closeMr(scenario.authorId, scenario.projectId, mrId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.Forbidden,
    });
  });

  it("T13：仅发起人可撤回，closed + author_withdrawn，通知主编与审稿人", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t13`);
    const deps = makeDeps(db);
    const mrId = await createInReviewMr(db, scenario, deps);
    const outboxBefore = (await projectOutboxRows(db, scenario.projectId)).length;

    expect(await withdrawMr(scenario.reviewerId, scenario.projectId, mrId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.Forbidden,
    });

    const result = await withdrawMr(scenario.authorId, scenario.projectId, mrId, {}, deps);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.Closed);
    expect(result.closeReason).toBe(CloseReasons.AuthorWithdrawn);
    expect(await notificationRecipients(db, scenario.projectId, Event.WithdrawnByAuthor)).toEqual(
      [scenario.ownerId, scenario.reviewerId].sort(),
    );
    expect((await projectOutboxRows(db, scenario.projectId)).length).toBe(outboxBefore + 2);
  });

  it("T13 非法：自审态撤回返回 invalid_transition", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t13-self`, { solo: true });
    const deps = makeDeps(db);
    const created = await mustOk(
      createMr(scenario.ownerId, scenario.projectId, null, { branchId: scenario.branchId }, deps),
    );
    const mrId = created.mrId;
    // 单人项目创建走 T2 进入 approved_self。
    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.ApprovedSelf);

    expect(await withdrawMr(scenario.ownerId, scenario.projectId, mrId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.InvalidTransition,
      status: Status.ApprovedSelf,
    });
    expect((await mrRow(db, mrId))?.status).toBe(Status.ApprovedSelf);
  });

  it("T14：主编撤销指派回到待指派，轮次不变、无新通知，原审稿人立即 404", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t14`);
    const deps = makeDeps(db);
    const mrId = await createInReviewMr(db, scenario, deps);
    const notificationsBefore = await projectNotifications(db, scenario.projectId);
    const outboxBefore = await projectOutboxRows(db, scenario.projectId);

    const result = await unassignMr(scenario.ownerId, scenario.projectId, mrId, {}, deps);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.PendingAssignment);
    expect(result.assigneeId).toBeNull();
    expect(result.roundNumber).toBe(1);
    expect(await projectNotifications(db, scenario.projectId)).toHaveLength(
      notificationsBefore.length,
    );
    expect((await projectOutboxRows(db, scenario.projectId)).length).toBe(outboxBefore.length);
    expect(await visibleEventTypes(db, scenario.reviewerId, scenario.projectId)).not.toContain(
      Event.ReviewerAssigned,
    );
    expect(
      await rejectionCode(() =>
        getMrDetail(scenario.reviewerId, scenario.projectId, mrId, { executor: db }),
      ),
    ).toBe(ErrorCodes.NotFound);

    const pending = await seedScenario(db, `${prefix}-t14-wrong`);
    const pendingMrId = await createPendingMr(db, pending, deps);
    expect(await unassignMr(pending.ownerId, pending.projectId, pendingMrId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.InvalidTransition,
      status: Status.PendingAssignment,
    });
  });

  it("T14/T15 非法：主编即发起人不得撤销或改派自己的审稿人", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t14-owner-author`);
    const deps = makeDeps(db);
    const created = await mustOk(
      createMr(
        scenario.ownerId,
        scenario.projectId,
        null,
        { branchId: scenario.ownerBranchId },
        deps,
      ),
    );
    const mrId = created.mrId;
    await mustOk(
      assignMr(
        scenario.ownerId,
        scenario.projectId,
        mrId,
        { assigneeCandidateId: scenario.reviewerId },
        deps,
      ),
    );

    expect(await unassignMr(scenario.ownerId, scenario.projectId, mrId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.Forbidden,
    });
    expect(
      await reassignMr(
        scenario.ownerId,
        scenario.projectId,
        mrId,
        { assigneeCandidateId: scenario.reviewer2Id },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.Forbidden });
    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.InReviewAwaitingReviewer);
    expect(row?.assigneeId).toBe(scenario.reviewerId);
  });

  it("T15：改派原子替换审稿人，状态轮次不变，原通知失效、新审稿人收到通知", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t15`);
    const deps = makeDeps(db);
    const mrId = await createInReviewMr(db, scenario, deps);
    const outboxBefore = (await projectOutboxRows(db, scenario.projectId)).length;

    const result = await reassignMr(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      { assigneeCandidateId: scenario.reviewer2Id },
      deps,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.InReviewAwaitingReviewer);
    expect(result.assigneeId).toBe(scenario.reviewer2Id);
    expect(result.roundNumber).toBe(1);
    // 旧审稿人的通知行保留但读时失效；新审稿人拿到新的 reviewer_assigned（02 §6）。
    expect(await notificationRecipients(db, scenario.projectId, Event.ReviewerAssigned)).toEqual(
      [scenario.reviewerId, scenario.reviewer2Id].sort(),
    );
    expect((await projectOutboxRows(db, scenario.projectId)).length).toBe(outboxBefore + 1);
    expect(await visibleEventTypes(db, scenario.reviewerId, scenario.projectId)).not.toContain(
      Event.ReviewerAssigned,
    );
    expect(await visibleEventTypes(db, scenario.reviewer2Id, scenario.projectId)).toContain(
      Event.ReviewerAssigned,
    );
    expect(
      await rejectionCode(() =>
        getMrDetail(scenario.reviewerId, scenario.projectId, mrId, { executor: db }),
      ),
    ).toBe(ErrorCodes.NotFound);
    const detail = await getMrDetail(scenario.reviewer2Id, scenario.projectId, mrId, {
      executor: db,
    });
    expect(detail.status).toBe(Status.InReviewAwaitingReviewer);
    expect(detail.assignee_id).toBe(scenario.reviewer2Id);
  });

  it("T15 非法：候选非法与越权都不改状态与 assignee", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t15-illegal`);
    const deps = makeDeps(db);
    const mrId = await createInReviewMr(db, scenario, deps);
    await mustOk(
      addCollaborator(
        scenario.authorId,
        scenario.projectId,
        mrId,
        { targetUserId: scenario.authorPeerId },
        deps,
      ),
    );
    const invalidCandidates: readonly (string | undefined)[] = [
      scenario.authorId,
      scenario.authorPeerId,
      scenario.outsiderId,
      undefined,
    ];
    for (const candidate of invalidCandidates) {
      const input = candidate === undefined ? {} : { assigneeCandidateId: candidate };
      expect(await reassignMr(scenario.ownerId, scenario.projectId, mrId, input, deps)).toEqual({
        ok: false,
        code: ErrorCodes.AssigneeInvalid,
      });
    }
    expect(
      await reassignMr(
        scenario.authorId,
        scenario.projectId,
        mrId,
        { assigneeCandidateId: scenario.reviewer2Id },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.Forbidden });
    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.InReviewAwaitingReviewer);
    expect(row?.assigneeId).toBe(scenario.reviewerId);
    expect(await collaboratorIdsOf(db, mrId)).toEqual([scenario.authorPeerId]);
  });
});
