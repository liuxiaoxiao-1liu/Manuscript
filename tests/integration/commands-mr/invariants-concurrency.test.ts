import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { checkInvariants, ErrorCodes, Event, Status, memberCount } from "@server/domain";
import { getMrDetail } from "@server/services";
import {
  addCollaborator,
  assignMr,
  createMr,
  reassignMr,
  requestChanges,
  resubmitMr,
  unassignMr,
} from "@server/services/commands/mr";
import type { NotificationPublisher } from "@server/services/commands/mr";

import {
  acquireSerializationLock,
  connectTestDatabase,
  probeDatabase,
  reportSkip,
} from "../support/database";
import {
  cleanupCommandPrefix,
  createPrefix,
  loadSnapshots,
  makeDeps,
  mrRow,
  notificationRecipients,
  projectNotifications,
  projectOutboxRows,
  roundRows,
  seedScenario,
} from "./support/harness";
import { createPendingMr, mustOk } from "./support/flow";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("MR 命令：事务回滚、并发双击与不变量", () => {
  const prefix = createPrefix("invariants");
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

  it("事务回滚：通知写入失败时状态、轮次、通知与 outbox 都不落库", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-rollback-assign`);
    const normal = makeDeps(db);
    const mrId = await createPendingMr(db, scenario, normal);
    const failingPublisher: NotificationPublisher = async () => {
      throw new Error("通知写入失败");
    };
    const failing = makeDeps(db, { publish: failingPublisher });

    await expect(
      assignMr(
        scenario.ownerId,
        scenario.projectId,
        mrId,
        { assigneeCandidateId: scenario.reviewerId },
        failing,
      ),
    ).rejects.toThrow("通知写入失败");

    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.PendingAssignment);
    expect(row?.assigneeId).toBeNull();
    expect(row?.roundNumber).toBe(1);
    expect(await notificationRecipients(db, scenario.projectId, Event.MrCreated)).toEqual([
      scenario.ownerId,
    ]);
    expect(await notificationRecipients(db, scenario.projectId, Event.ReviewerAssigned)).toEqual(
      [],
    );
    expect(await projectNotifications(db, scenario.projectId)).toHaveLength(1);
    expect(await projectOutboxRows(db, scenario.projectId)).toHaveLength(1);
  });

  it("事务回滚：创建 MR 时通知写入失败，MR 与轮次都不落库", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-rollback-create`);
    const failingPublisher: NotificationPublisher = async () => {
      throw new Error("通知写入失败");
    };

    await expect(
      createMr(
        scenario.authorId,
        scenario.projectId,
        null,
        { branchId: scenario.branchId },
        makeDeps(db, { publish: failingPublisher }),
      ),
    ).rejects.toThrow("通知写入失败");

    expect((await loadSnapshots(db, scenario.projectId)).mrs).toHaveLength(0);
    expect(await projectNotifications(db, scenario.projectId)).toHaveLength(0);
    expect(await projectOutboxRows(db, scenario.projectId)).toHaveLength(0);
  });

  it("并发双击创建（单人项目）：只成功一条未结 MR，另一条 active_mr_exists", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-solo-race`, { solo: true });
    const deps = makeDeps(db);

    const results = await Promise.all([
      createMr(scenario.ownerId, scenario.projectId, null, { branchId: scenario.branchId }, deps),
      createMr(scenario.ownerId, scenario.projectId, null, { branchId: scenario.branchId }, deps),
    ]);

    const successes = results.filter((result) => result.ok);
    const failures = results.filter((result) => !result.ok);
    expect(successes).toHaveLength(1);
    expect(failures).toEqual([{ ok: false, code: ErrorCodes.ActiveMrExists }]);
    const success = successes[0];
    if (success === undefined || !success.ok) {
      throw new Error("期望存在一条成功的创建结果");
    }
    expect(success.status).toBe(Status.ApprovedSelf);
    expect(success.wasSelfReview).toBe(true);

    const snapshots = await loadSnapshots(db, scenario.projectId);
    expect(snapshots.mrs).toHaveLength(1);
    expect(snapshots.mrs[0]?.status).toBe(Status.ApprovedSelf);
    expect(snapshots.mrs.filter((mr) => mr.status === Status.ApprovedSelf)).toHaveLength(1);
    expect(await roundRows(db, success.mrId)).toHaveLength(1);
    expect(await projectNotifications(db, scenario.projectId)).toHaveLength(0);
    expect(await projectOutboxRows(db, scenario.projectId)).toHaveLength(0);
  });

  it("并发指派双击：只有一个成功，审稿人通知与 outbox 不重复", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-assign-race`);
    const deps = makeDeps(db);
    const mrId = await createPendingMr(db, scenario, deps);
    const input = { assigneeCandidateId: scenario.reviewerId };

    const results = await Promise.all([
      assignMr(scenario.ownerId, scenario.projectId, mrId, input, deps),
      assignMr(scenario.ownerId, scenario.projectId, mrId, input, deps),
    ]);

    const successes = results.filter((result) => result.ok);
    const failures = results.filter((result) => !result.ok);
    expect(successes).toHaveLength(1);
    expect(failures).toEqual([
      {
        ok: false,
        code: ErrorCodes.InvalidTransition,
        status: Status.InReviewAwaitingReviewer,
      },
    ]);

    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.InReviewAwaitingReviewer);
    expect(row?.assigneeId).toBe(scenario.reviewerId);
    expect(row?.roundNumber).toBe(1);
    expect(await notificationRecipients(db, scenario.projectId, Event.ReviewerAssigned)).toEqual([
      scenario.reviewerId,
    ]);
    const outbox = await projectOutboxRows(db, scenario.projectId);
    expect(outbox.filter((item) => item.payload.event_type === Event.MrCreated)).toHaveLength(1);
    expect(
      outbox.filter((item) => item.payload.event_type === Event.ReviewerAssigned),
    ).toHaveLength(1);
  });

  it("不变量校验：连续操作后不变量 1/2/4 无违规且终态外状态满足约束", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-invariants`);
    const deps = makeDeps(db);
    const mrId = await createPendingMr(db, scenario, deps);
    await mustOk(
      assignMr(
        scenario.ownerId,
        scenario.projectId,
        mrId,
        { assigneeCandidateId: scenario.reviewerId },
        deps,
      ),
    );
    await mustOk(
      addCollaborator(
        scenario.authorId,
        scenario.projectId,
        mrId,
        { targetUserId: scenario.authorPeerId },
        deps,
      ),
    );
    await mustOk(requestChanges(scenario.reviewerId, scenario.projectId, mrId, {}, deps));
    await mustOk(resubmitMr(scenario.authorId, scenario.projectId, mrId, {}, deps));
    await mustOk(
      reassignMr(
        scenario.ownerId,
        scenario.projectId,
        mrId,
        { assigneeCandidateId: scenario.reviewer2Id },
        deps,
      ),
    );

    const snapshots = await loadSnapshots(db, scenario.projectId);
    expect(checkInvariants(snapshots.project, snapshots.mrs)).toEqual([]);
    const mr = snapshots.mrs.find((item) => item.id === mrId);
    expect(mr?.status).toBe(Status.InReviewAwaitingReviewer);
    expect(mr?.assigneeId).toBe(scenario.reviewer2Id);
    expect(mr?.assigneeId).not.toBe(mr?.authorId);
    expect(mr?.collaboratorIds).not.toContain(mr?.assigneeId);
    const assigneeId = mr?.assigneeId;
    expect(snapshots.project.members.some((member) => member.userId === assigneeId)).toBe(true);

    const solo = await seedScenario(db, `${prefix}-invariants-solo`, { solo: true });
    await createMr(solo.ownerId, solo.projectId, null, { branchId: solo.branchId }, deps);
    const soloSnapshots = await loadSnapshots(db, solo.projectId);
    expect(memberCount(soloSnapshots.project)).toBe(1);
    expect(checkInvariants(soloSnapshots.project, soloSnapshots.mrs)).toEqual([]);
    expect(soloSnapshots.mrs.filter((item) => item.status === Status.ApprovedSelf)).toHaveLength(1);
  });

  it("不变量 5 例外：撤销指派后原审稿人 404，但若其仍是主编则保留可见性", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-owner-assignee`);
    const deps = makeDeps(db);
    const mrId = await createPendingMr(db, scenario, deps);
    await mustOk(
      assignMr(
        scenario.ownerId,
        scenario.projectId,
        mrId,
        { assigneeCandidateId: scenario.ownerId },
        deps,
      ),
    );
    expect(
      (await getMrDetail(scenario.ownerId, scenario.projectId, mrId, { executor: db })).status,
    ).toBe(Status.InReviewAwaitingReviewer);

    await mustOk(unassignMr(scenario.ownerId, scenario.projectId, mrId, {}, deps));
    expect((await mrRow(db, mrId))?.status).toBe(Status.PendingAssignment);
    expect(
      (await getMrDetail(scenario.ownerId, scenario.projectId, mrId, { executor: db })).status,
    ).toBe(Status.PendingAssignment);
  });
});
