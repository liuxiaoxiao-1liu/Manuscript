import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { ErrorCodes, Event, Status } from "@server/domain";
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
  allocateParagraphs,
  cleanupMergePrefix,
  createMergePrefix,
  idempotencyRow,
  mainRevisionRows,
  mainSnapshotRows,
  mrRow,
  notificationRecipients,
  projectNotifications,
  projectOutboxRows,
  projectPointer,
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

suite("合并命令 T10 / T11：写主干、内容快照、幂等与拒绝路径", () => {
  const prefix = createMergePrefix("merge");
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

  async function seedApprovedMerge(sub: string): Promise<{
    readonly scenario: Awaited<ReturnType<typeof seedMergeScenario>>;
    readonly mrId: string;
    readonly token1: string;
    readonly p1: string;
    readonly p2: string;
  }> {
    const db = database().db;
    const scenario = await seedMergeScenario(db, sub);
    const [p1, p2] = await allocateParagraphs(db, scenario.projectId, 2);
    if (p1 === undefined || p2 === undefined) {
      throw new Error("段落 ID 分配失败");
    }
    const token1 = `${sub}-token-1`;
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
      baseRevisionInternal: "1",
      headRevisionInternal: commitId,
    });
    return { scenario, mrId, token1, p1, p2 };
  }

  it("T10 合并成功：写主干与内容快照，版本号/position 连续，通知发起人与审稿人", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const { scenario, mrId, token1, p1, p2 } = await seedApprovedMerge(`${prefix}-t10`);
    const requestId = `${prefix}-t10-request`;

    const result = await mergeMr(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      { expectedMainRevisionToken: token1, clientRequestId: requestId },
      deps,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.Merged);
    expect(result.version_no).toBe(2);
    expect(result.main_revision_token).not.toBe(token1);
    expect(result.merge_snapshot).toEqual({
      versionNo: 2,
      mainRevisionSeq: 2,
      mainRevisionToken: result.main_revision_token,
      mergedAt: TEST_NOW.toISOString(),
      paragraphIds: [p1],
    });

    const pointer = await projectPointer(db, scenario.projectId);
    expect(pointer).toEqual({ seq: 2, token: result.main_revision_token });
    const revisions = await mainRevisionRows(db, scenario.projectId);
    expect(revisions.map((row) => row.seq)).toEqual([1, 2]);
    expect(revisions.map((row) => row.versionNo)).toEqual([1, 2]);
    expect(revisions[1]?.token).toBe(result.main_revision_token);

    const snapshot = await mainSnapshotRows(db, scenario.projectId, 2);
    expect(snapshot.map((row) => row.position)).toEqual([0, 1]);
    expect(snapshot.map((row) => row.paragraphId)).toEqual([p1, p2]);
    expect(snapshot.map((row) => row.content)).toEqual(["分支一", "基线二"]);
    expect(snapshot.every((row) => row.isTombstone === false)).toBe(true);

    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.Merged);
    expect(row?.mergeSnapshot).toEqual(result.merge_snapshot);
    expect(await notificationRecipients(db, scenario.projectId, Event.Merged)).toEqual(
      [scenario.authorId, scenario.reviewerId].sort(),
    );
    const notifications = await projectNotifications(db, scenario.projectId);
    expect(notifications).toHaveLength(2);
    expect(notifications.every((item) => item.eventType === Event.Merged)).toBe(true);
    expect(notifications.every((item) => item.permanent === true)).toBe(true);
    const outbox = await projectOutboxRows(db, scenario.projectId);
    expect(outbox).toHaveLength(2);
    expect(outbox.every((item) => item.payload.event_type === Event.Merged)).toBe(true);
  });

  it("幂等重放：同 client_request_id 原样返回首次结果，主干只前进 1、通知不重复", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const { scenario, mrId, token1 } = await seedApprovedMerge(`${prefix}-idem`);
    const requestId = `${prefix}-idem-request`;
    const input = { expectedMainRevisionToken: token1, clientRequestId: requestId };

    const first = await mergeMr(scenario.ownerId, scenario.projectId, mrId, input, deps);
    expect(first.ok).toBe(true);
    if (!first.ok) {
      return;
    }
    expect(await mainRevisionRows(db, scenario.projectId)).toHaveLength(2);

    const replay = await mergeMr(scenario.ownerId, scenario.projectId, mrId, input, deps);
    expect(replay).toEqual(first);
    expect(await mainRevisionRows(db, scenario.projectId)).toHaveLength(2);
    expect(await projectPointer(db, scenario.projectId)).toEqual({
      seq: 2,
      token: first.main_revision_token,
    });
    expect(await projectNotifications(db, scenario.projectId)).toHaveLength(2);
    expect(await projectOutboxRows(db, scenario.projectId)).toHaveLength(2);
    expect(await idempotencyRow(db, mrId, requestId)).not.toBeNull();

    const mergedReplay = await mergeMr(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      { expectedMainRevisionToken: token1, clientRequestId: `${prefix}-idem-request-2` },
      deps,
    );
    expect(mergedReplay).toEqual(first);
    expect(await mainRevisionRows(db, scenario.projectId)).toHaveLength(2);
  });

  it("缺 expected_main_revision_token 返回 missing_revision，不写主干不留幂等占位", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const sub = `${prefix}-missing`;
    const scenario = await seedMergeScenario(db, sub);
    const mrId = `${sub}-mr`;
    await seedMergeMr(db, {
      id: mrId,
      projectId: scenario.projectId,
      authorId: scenario.authorId,
      branchId: scenario.branchId,
      status: Status.ApprovedPendingMerge,
      assigneeId: scenario.reviewerId,
      approvedBaseToken: scenario.initialMainToken,
    });

    const result = await mergeMr(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      { clientRequestId: `${sub}-request` },
      deps,
    );
    expect(result).toEqual({ ok: false, code: ErrorCodes.MissingRevision });
    expect(await projectPointer(db, scenario.projectId)).toEqual({
      seq: 0,
      token: scenario.initialMainToken,
    });
    expect(await mainRevisionRows(db, scenario.projectId)).toEqual([]);
    expect((await mrRow(db, mrId))?.status).toBe(Status.ApprovedPendingMerge);
    expect(await idempotencyRow(db, mrId, `${sub}-request`)).toBeNull();
  });

  it("closed 与非可合并状态返回 invalid_transition，状态与主干不变", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const sub = `${prefix}-invalid`;
    const scenario = await seedMergeScenario(db, sub);
    const closedId = `${sub}-closed`;
    const pendingId = `${sub}-pending`;
    await seedMergeMr(db, {
      id: closedId,
      projectId: scenario.projectId,
      authorId: scenario.authorId,
      branchId: scenario.branchId,
      status: Status.Closed,
      assigneeId: scenario.reviewerId,
    });
    await seedMergeMr(db, {
      id: pendingId,
      projectId: scenario.projectId,
      authorId: scenario.authorId,
      branchId: scenario.branchId,
      status: Status.PendingAssignment,
    });

    expect(
      await mergeMr(
        scenario.ownerId,
        scenario.projectId,
        closedId,
        {
          expectedMainRevisionToken: scenario.initialMainToken,
          clientRequestId: `${sub}-closed-request`,
        },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.InvalidTransition, status: Status.Closed });
    expect(
      await mergeMr(
        scenario.ownerId,
        scenario.projectId,
        pendingId,
        {
          expectedMainRevisionToken: scenario.initialMainToken,
          clientRequestId: `${sub}-pending-request`,
        },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.InvalidTransition, status: Status.PendingAssignment });

    expect((await mrRow(db, closedId))?.status).toBe(Status.Closed);
    expect((await mrRow(db, pendingId))?.status).toBe(Status.PendingAssignment);
    expect(await mainRevisionRows(db, scenario.projectId)).toEqual([]);
    expect(await idempotencyRow(db, closedId, `${sub}-closed-request`)).toBeNull();
    expect(await idempotencyRow(db, pendingId, `${sub}-pending-request`)).toBeNull();
  });

  it("空锚点（approved_base_token 为 NULL）T10 返回 invalid_transition，状态与主干不变", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const sub = `${prefix}-null-anchor`;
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
      snapshot: snapshotOf([activeEntry(p1, 0, "主干一")]),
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
      assigneeId: scenario.reviewerId,
      approvedBaseToken: null,
      baseRevisionInternal: null,
      headRevisionInternal: commitId,
    });

    const result = await mergeMr(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      { expectedMainRevisionToken: token1, clientRequestId: `${sub}-request` },
      deps,
    );
    expect(result).toEqual({
      ok: false,
      code: ErrorCodes.InvalidTransition,
      status: Status.ApprovedPendingMerge,
    });
    expect((await mrRow(db, mrId))?.status).toBe(Status.ApprovedPendingMerge);
    expect(await projectPointer(db, scenario.projectId)).toEqual({ seq: 1, token: token1 });
    expect(await mainRevisionRows(db, scenario.projectId)).toHaveLength(1);
    expect(await idempotencyRow(db, mrId, `${sub}-request`)).toBeNull();
  });

  it("空锚点 T11 自审合并返回 invalid_transition，状态不变", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const sub = `${prefix}-null-anchor-self`;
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
      approvedBaseToken: null,
      wasSelfReview: true,
      headRevisionInternal: commitId,
    });

    const result = await mergeMr(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      {
        expectedMainRevisionToken: scenario.initialMainToken,
        clientRequestId: `${sub}-request`,
      },
      deps,
    );
    expect(result).toEqual({
      ok: false,
      code: ErrorCodes.InvalidTransition,
      status: Status.ApprovedSelf,
    });
    expect((await mrRow(db, mrId))?.status).toBe(Status.ApprovedSelf);
    expect(await mainRevisionRows(db, scenario.projectId)).toEqual([]);
    expect(await idempotencyRow(db, mrId, `${sub}-request`)).toBeNull();
  });

  it("T11 自审合并：approved_self 合并成功且不产生通知", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const sub = `${prefix}-t11`;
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

    const result = await mergeMr(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      { expectedMainRevisionToken: scenario.initialMainToken, clientRequestId: `${sub}-request` },
      deps,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.Merged);
    expect(result.version_no).toBe(1);
    const snapshot = await mainSnapshotRows(db, scenario.projectId, 1);
    expect(snapshot.map((row) => row.position)).toEqual([0]);
    expect(snapshot.map((row) => row.content)).toEqual(["自审段落"]);
    expect((await mrRow(db, mrId))?.status).toBe(Status.Merged);
    expect(await projectNotifications(db, scenario.projectId)).toEqual([]);
    expect(await projectOutboxRows(db, scenario.projectId)).toEqual([]);
  });
});
