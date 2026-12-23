import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { ErrorCodes, Event, Status, validateNotificationPayload } from "@server/domain";
import { createMr } from "@server/services/commands/mr";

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
import { mustOk } from "./support/flow";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("MR 命令：创建 MR（T1 / T2）", () => {
  const prefix = createPrefix("create");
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

  it("T1：多人项目创建 MR 进入待指派，建第 1 轮并通知主编与 outbox", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t1`);
    const deps = makeDeps(db);

    const result = await createMr(
      scenario.authorId,
      scenario.projectId,
      null,
      { branchId: scenario.branchId },
      deps,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.PendingAssignment);
    expect(result.roundNumber).toBe(1);
    expect(result.assigneeId).toBeNull();
    expect(result.wasSelfReview).toBe(false);
    expect(result.approvedBaseToken).toBeNull();

    const row = await mrRow(db, result.mrId);
    expect(row?.status).toBe(Status.PendingAssignment);
    expect(row?.wasSelfReview).toBe(false);
    expect(await roundRows(db, result.mrId)).toHaveLength(1);
    expect(await notificationRecipients(db, scenario.projectId, Event.MrCreated)).toEqual([
      scenario.ownerId,
    ]);

    const rows = await projectNotifications(db, scenario.projectId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.resourceType).toBe("merge_request");
    expect(rows[0]?.resourceId).toBe(result.mrId);
    expect(rows[0]?.permanent).toBe(false);

    const outbox = await projectOutboxRows(db, scenario.projectId);
    expect(outbox).toHaveLength(1);
    const payload = outbox[0]?.payload;
    expect(payload?.event_type).toBe(Event.MrCreated);
    expect(payload?.mr_id).toBe(result.mrId);
    const validation = validateNotificationPayload(payload);
    expect(validation).toEqual({ ok: true, forbiddenPaths: [], unknownPaths: [] });
  });

  it("T1 非法：非成员、归档项目、缺分支、项目不存在", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t1-illegal`);
    const deps = makeDeps(db);

    expect(
      await createMr(
        scenario.outsiderId,
        scenario.projectId,
        null,
        { branchId: scenario.branchId },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.Forbidden });
    expect(await createMr(scenario.authorId, scenario.projectId, null, {}, deps)).toEqual({
      ok: false,
      code: ErrorCodes.NotFound,
    });
    expect(
      await createMr(
        scenario.authorId,
        scenario.projectId,
        null,
        { branchId: `${scenario.prefix}-missing-branch` },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.NotFound });
    expect(
      await createMr(
        scenario.authorId,
        `${scenario.prefix}-no-project`,
        null,
        { branchId: scenario.branchId },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.NotFound });

    const archived = await seedScenario(db, `${prefix}-t1-archived`, { archived: true });
    expect(
      await createMr(
        archived.authorId,
        archived.projectId,
        null,
        { branchId: archived.branchId },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.ProjectArchived });
    expect((await loadSnapshots(db, scenario.projectId)).mrs).toHaveLength(0);
  });

  it("T2：单人项目创建进入自审态，置 was_self_review、写锚点、无通知", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t2`, { solo: true });
    const deps = makeDeps(db);

    const result = await createMr(
      scenario.ownerId,
      scenario.projectId,
      null,
      { branchId: scenario.branchId },
      deps,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.ApprovedSelf);
    expect(result.wasSelfReview).toBe(true);
    expect(result.approvedBaseToken).toBe(scenario.initialMainToken);
    expect(result.roundNumber).toBe(1);
    const row = await mrRow(db, result.mrId);
    expect(row?.wasSelfReview).toBe(true);
    expect(row?.approvedBaseToken).toBe(scenario.initialMainToken);
    expect(await roundRows(db, result.mrId)).toHaveLength(1);
    expect(await projectNotifications(db, scenario.projectId)).toHaveLength(0);
    expect(await projectOutboxRows(db, scenario.projectId)).toHaveLength(0);
  });

  it("T2 非法：单人项目第二条未结 MR 返回 active_mr_exists", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-t2-active`, { solo: true });
    const deps = makeDeps(db);
    await mustOk(
      createMr(scenario.ownerId, scenario.projectId, null, { branchId: scenario.branchId }, deps),
    );

    expect(
      await createMr(
        scenario.ownerId,
        scenario.projectId,
        null,
        { branchId: scenario.branchId },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.ActiveMrExists });
    const snapshots = await loadSnapshots(db, scenario.projectId);
    expect(snapshots.mrs).toHaveLength(1);
    expect(snapshots.mrs[0]?.status).toBe(Status.ApprovedSelf);
  });
});
