import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { ErrorCodes, Event, Status } from "@server/domain";
import {
  addCollaborator,
  assignMr,
  rejectAssignment,
  requestChanges,
  resubmitMr,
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
  projectOutboxRows,
  roundRows,
  seedScenario,
  visibleEventTypes,
} from "./support/harness";
import { createAwaitingAuthorMr, createInReviewMr, createPendingMr, mustOk } from "./support/flow";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("MR 命令：审阅段转移（T3–T6）", () => {
  const prefix = createPrefix("assign-review");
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

  it("T3：指派合法候选写入 assignee_id 并通知审稿人", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t3`);
    const deps = makeDeps(db);
    const mrId = await createPendingMr(db, scenario, deps);
    const outboxBefore = (await projectOutboxRows(db, scenario.projectId)).length;

    const result = await assignMr(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      { assigneeCandidateId: scenario.reviewerId },
      deps,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.InReviewAwaitingReviewer);
    expect(result.assigneeId).toBe(scenario.reviewerId);
    expect(result.roundNumber).toBe(1);
    expect((await mrRow(db, mrId))?.assigneeId).toBe(scenario.reviewerId);
    expect(await notificationRecipients(db, scenario.projectId, Event.ReviewerAssigned)).toEqual([
      scenario.reviewerId,
    ]);
    expect((await projectOutboxRows(db, scenario.projectId)).length).toBe(outboxBefore + 1);

    expect(
      await assignMr(
        scenario.ownerId,
        scenario.projectId,
        mrId,
        { assigneeCandidateId: scenario.reviewer2Id },
        deps,
      ),
    ).toEqual({
      ok: false,
      code: ErrorCodes.InvalidTransition,
      status: Status.InReviewAwaitingReviewer,
    });
  });

  it("T3 非法：候选为发起人 / 协作者 / 非成员 / 缺参数，非主编越权", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t3-illegal`);
    const deps = makeDeps(db);
    const mrId = await createPendingMr(db, scenario, deps);
    await mustOk(
      addCollaborator(
        scenario.authorId,
        scenario.projectId,
        mrId,
        { targetUserId: scenario.authorPeerId },
        deps,
      ),
    );

    const invalidCases: readonly (string | undefined)[] = [
      scenario.authorId,
      scenario.authorPeerId,
      scenario.outsiderId,
      undefined,
    ];
    for (const candidate of invalidCases) {
      const input = candidate === undefined ? {} : { assigneeCandidateId: candidate };
      expect(await assignMr(scenario.ownerId, scenario.projectId, mrId, input, deps)).toEqual({
        ok: false,
        code: ErrorCodes.AssigneeInvalid,
      });
    }
    expect(
      await assignMr(
        scenario.authorId,
        scenario.projectId,
        mrId,
        { assigneeCandidateId: scenario.reviewerId },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.Forbidden });

    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.PendingAssignment);
    expect(row?.assigneeId).toBeNull();
    expect(await collaboratorIdsOf(db, mrId)).toEqual([scenario.authorPeerId]);
  });

  it("T4：审稿人拒绝指派回到待指派，通知主编并让原指派通知失效", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t4`);
    const deps = makeDeps(db);
    const mrId = await createInReviewMr(db, scenario, deps);
    expect(await visibleEventTypes(db, scenario.reviewerId, scenario.projectId)).toContain(
      Event.ReviewerAssigned,
    );

    const result = await rejectAssignment(scenario.reviewerId, scenario.projectId, mrId, {}, deps);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.PendingAssignment);
    expect(result.assigneeId).toBeNull();
    expect(result.roundNumber).toBe(1);
    expect(await notificationRecipients(db, scenario.projectId, Event.AssignmentRejected)).toEqual([
      scenario.ownerId,
    ]);
    expect(await visibleEventTypes(db, scenario.reviewerId, scenario.projectId)).not.toContain(
      Event.ReviewerAssigned,
    );
  });

  it("T4 非法：越状态与越权", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t4-illegal`);
    const deps = makeDeps(db);
    const pendingMrId = await createPendingMr(db, scenario, deps);
    expect(
      await rejectAssignment(scenario.ownerId, scenario.projectId, pendingMrId, {}, deps),
    ).toEqual({
      ok: false,
      code: ErrorCodes.InvalidTransition,
      status: Status.PendingAssignment,
    });

    const reviewingMrId = await createInReviewMr(db, scenario, deps);
    expect(
      await rejectAssignment(scenario.authorId, scenario.projectId, reviewingMrId, {}, deps),
    ).toEqual({ ok: false, code: ErrorCodes.Forbidden });
  });

  it("T5：审稿人请求修改迁到待我修改，仅通知发起人", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t5`);
    const deps = makeDeps(db);
    const mrId = await createInReviewMr(db, scenario, deps);

    expect(await requestChanges(scenario.ownerId, scenario.projectId, mrId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.Forbidden,
    });

    const result = await requestChanges(scenario.reviewerId, scenario.projectId, mrId, {}, deps);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.InReviewAwaitingAuthor);
    expect(result.assigneeId).toBe(scenario.reviewerId);
    expect(await notificationRecipients(db, scenario.projectId, Event.ChangesRequested)).toEqual([
      scenario.authorId,
    ]);
    expect(await requestChanges(scenario.reviewerId, scenario.projectId, mrId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.InvalidTransition,
      status: Status.InReviewAwaitingAuthor,
    });
  });

  it("T6：发起人重新提交轮次 +1 并建新轮次，仅通知审稿人", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t6`);
    const deps = makeDeps(db);
    const mrId = await createAwaitingAuthorMr(db, scenario, deps);
    await mustOk(
      addCollaborator(
        scenario.authorId,
        scenario.projectId,
        mrId,
        { targetUserId: scenario.authorPeerId },
        deps,
      ),
    );
    const outboxBefore = (await projectOutboxRows(db, scenario.projectId)).length;

    expect(await resubmitMr(scenario.authorPeerId, scenario.projectId, mrId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.Forbidden,
    });
    expect(await resubmitMr(scenario.reviewerId, scenario.projectId, mrId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.Forbidden,
    });

    const result = await resubmitMr(scenario.authorId, scenario.projectId, mrId, {}, deps);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.InReviewAwaitingReviewer);
    expect(result.roundNumber).toBe(2);
    expect(result.assigneeId).toBe(scenario.reviewerId);
    const rounds = await roundRows(db, mrId);
    expect(rounds.map((round) => round.roundNumber)).toEqual([1, 2]);
    expect(rounds[0]?.voidedAt).toBeNull();
    expect(await notificationRecipients(db, scenario.projectId, Event.Resubmitted)).toEqual([
      scenario.reviewerId,
    ]);
    expect((await projectOutboxRows(db, scenario.projectId)).length).toBe(outboxBefore + 1);
    expect(await resubmitMr(scenario.authorId, scenario.projectId, mrId, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.InvalidTransition,
      status: Status.InReviewAwaitingReviewer,
    });
  });
});
