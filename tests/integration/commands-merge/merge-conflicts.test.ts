import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { ErrorCodes, Event, Status } from "@server/domain";
import { OWNER_ROLE } from "@server/repositories";
import { mergeMr } from "@server/services/commands/mr";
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
  addProjectMember,
  allocateParagraphs,
  cleanupMergePrefix,
  createMergePrefix,
  idempotencyRow,
  mainRevisionRows,
  mrRow,
  notificationRecipients,
  projectNotifications,
  projectOutboxRows,
  projectPointer,
  roundRows,
  seedBranchCommit,
  seedMainRevision,
  seedMergeMr,
  seedMergeScenario,
  snapshotOf,
  TEST_NOW,
} from "./support";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("合并命令 T10 / T11：锚点推进、冲突、自审资格与 CAS 拒绝", () => {
  const prefix = createMergePrefix("conflicts");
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

  async function seedDriftedApproved(
    sub: string,
    mode: "intersection" | "disjoint",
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
      baseRevisionInternal: "1",
      headRevisionInternal: commitId,
    });
    await seedMainRevision(db, {
      projectId: scenario.projectId,
      seq: 2,
      token: token2,
      snapshot: snapshotOf(
        mode === "intersection"
          ? [activeEntry(p1, 0, "主干改一"), activeEntry(p2, 1, "基线二")]
          : [activeEntry(p1, 0, "基线一"), activeEntry(p2, 1, "主干改二")],
      ),
    });
    return { scenario, mrId, token1, token2 };
  }

  it("锚点落后主干且无交集：main_advanced 附新 token，只刷锚点、状态轮次不变", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const { scenario, mrId, token2 } = await seedDriftedApproved(`${prefix}-advance`, "disjoint");
    const requestId = `${prefix}-advance-request`;

    const result = await mergeMr(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      { expectedMainRevisionToken: token2, clientRequestId: requestId },
      deps,
    );
    expect(result).toEqual({
      ok: false,
      code: ErrorCodes.MainAdvanced,
      current_main_revision_token: token2,
    });
    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.ApprovedPendingMerge);
    expect(row?.roundNumber).toBe(2);
    expect(row?.approvedBaseToken).toBe(token2);
    expect(await projectPointer(db, scenario.projectId)).toEqual({ seq: 2, token: token2 });
    expect((await mainRevisionRows(db, scenario.projectId)).map((item) => item.seq)).toEqual([
      1, 2,
    ]);
    expect(await projectNotifications(db, scenario.projectId)).toEqual([]);
    expect(await projectOutboxRows(db, scenario.projectId)).toEqual([]);
    expect(await idempotencyRow(db, mrId, requestId)).toBeNull();
  });

  it("锚点落后主干且有交集：conflict_detected，迁 approved_conflicted 并通知主编与发起人", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const { scenario, mrId, token1, token2 } = await seedDriftedApproved(
      `${prefix}-conflict`,
      "intersection",
    );
    const requestId = `${prefix}-conflict-request`;

    const result = await mergeMr(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      { expectedMainRevisionToken: token2, clientRequestId: requestId },
      deps,
    );
    expect(result).toEqual({ ok: false, code: ErrorCodes.ConflictDetected });
    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.ApprovedConflicted);
    expect(row?.roundNumber).toBe(2);
    expect(row?.approvedBaseToken).toBe(token1);
    expect(await projectPointer(db, scenario.projectId)).toEqual({ seq: 2, token: token2 });
    expect((await mainRevisionRows(db, scenario.projectId)).map((item) => item.seq)).toEqual([
      1, 2,
    ]);
    expect(await notificationRecipients(db, scenario.projectId, Event.ConflictDetected)).toEqual(
      [scenario.authorId, scenario.ownerId].sort(),
    );
    const notifications = await projectNotifications(db, scenario.projectId);
    expect(notifications).toHaveLength(2);
    expect(notifications.every((item) => item.eventType === Event.ConflictDetected)).toBe(true);
    expect((await projectOutboxRows(db, scenario.projectId)).length).toBe(2);
    expect(await idempotencyRow(db, mrId, requestId)).toBeNull();
  });

  it("approved_self 资格复核失败：self_review_no_longer_valid 并走 T16a，通知其他主编", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const sub = `${prefix}-self`;
    const scenario = await seedMergeScenario(db, sub, { solo: true });
    const [p1] = await allocateParagraphs(db, scenario.projectId, 1);
    if (p1 === undefined) {
      throw new Error("段落 ID 分配失败");
    }
    const commitId = `${sub}-commit-1`;
    await seedBranchCommit(db, {
      projectId: scenario.projectId,
      branchId: scenario.branchId,
      commitId,
      seq: 1,
      snapshot: snapshotOf([activeEntry(p1, 0, "自审段落")]),
    });
    const mrId = `${sub}-mr`;
    await seedMergeMr(db, {
      id: mrId,
      projectId: scenario.projectId,
      authorId: scenario.ownerId,
      branchId: scenario.branchId,
      status: Status.ApprovedSelf,
      assigneeId: null,
      approvedBaseToken: scenario.initialMainToken,
      wasSelfReview: true,
      headRevisionInternal: commitId,
    });
    // 模拟并发窗口：成员已增至 2，但 T16a 尚未跑过，MR 仍停在 approved_self。
    await addProjectMember(db, scenario.projectId, scenario.owner2Id, OWNER_ROLE);
    const requestId = `${sub}-request`;

    const result = await mergeMr(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      { expectedMainRevisionToken: scenario.initialMainToken, clientRequestId: requestId },
      deps,
    );
    expect(result).toEqual({ ok: false, code: ErrorCodes.SelfReviewNoLongerValid });
    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.PendingAssignment);
    expect(row?.roundNumber).toBe(2);
    expect(row?.approvedBaseToken).toBeNull();
    expect(row?.wasSelfReview).toBe(true);
    const rounds = await roundRows(db, mrId);
    expect(rounds.map((item) => item.roundNumber)).toEqual([1, 2]);
    expect(rounds[0]?.voidedByEvent).toBe("T16a");
    expect(rounds[0]?.voidedAt).not.toBeNull();
    expect(rounds[1]?.voidedAt).toBeNull();
    expect(await notificationRecipients(db, scenario.projectId, Event.MrCreated)).toEqual([
      scenario.owner2Id,
    ]);
    const outbox = await projectOutboxRows(db, scenario.projectId);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.payload.event_type).toBe(Event.MrCreated);
    expect(outbox[0]?.payload.user_id).toBe(scenario.owner2Id);
    expect(await projectPointer(db, scenario.projectId)).toEqual({
      seq: 0,
      token: scenario.initialMainToken,
    });
    expect(await mainRevisionRows(db, scenario.projectId)).toEqual([]);
    expect(await idempotencyRow(db, mrId, requestId)).toBeNull();
  });

  it("锚点与主干一致但客户端 token 不匹配：main_advanced 附当前 token，不重算冲突", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const sub = `${prefix}-cas`;
    const scenario = await seedMergeScenario(db, sub);
    const [p1] = await allocateParagraphs(db, scenario.projectId, 1);
    if (p1 === undefined) {
      throw new Error("段落 ID 分配失败");
    }
    const token1 = `${sub}-token-1`;
    await seedMainRevision(db, {
      projectId: scenario.projectId,
      seq: 1,
      token: token1,
      snapshot: snapshotOf([activeEntry(p1, 0, "基线一")]),
    });
    const commitId = `${sub}-commit-1`;
    await seedBranchCommit(db, {
      projectId: scenario.projectId,
      branchId: scenario.branchId,
      commitId,
      seq: 1,
      snapshot: snapshotOf([activeEntry(p1, 0, "分支一")]),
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
      baseRevisionInternal: "1",
      headRevisionInternal: commitId,
    });
    const requestId = `${sub}-request`;

    const result = await mergeMr(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      { expectedMainRevisionToken: `${sub}-stale-token`, clientRequestId: requestId },
      deps,
    );
    expect(result).toEqual({
      ok: false,
      code: ErrorCodes.MainAdvanced,
      current_main_revision_token: token1,
    });
    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.ApprovedPendingMerge);
    expect(row?.roundNumber).toBe(1);
    expect(row?.approvedBaseToken).toBe(token1);
    expect(await projectPointer(db, scenario.projectId)).toEqual({ seq: 1, token: token1 });
    expect((await mainRevisionRows(db, scenario.projectId)).map((item) => item.seq)).toEqual([1]);
    expect(await projectNotifications(db, scenario.projectId)).toEqual([]);
    expect(await projectOutboxRows(db, scenario.projectId)).toEqual([]);
    expect(await idempotencyRow(db, mrId, requestId)).toBeNull();
  });
});
