import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { ErrorCodes, Status } from "@server/domain";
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
  projectNotifications,
  projectOutboxRows,
  seedBranchCommit,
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
