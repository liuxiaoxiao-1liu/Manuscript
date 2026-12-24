import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { ErrorCodes, Event, Status, validateNotificationPayload } from "@server/domain";
import { getMrDetail } from "@server/services";
import { addCollaborator, assignMr, removeCollaborator } from "@server/services/commands/mr";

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
import { createPendingMr, mustOk } from "./support/flow";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("MR 命令：协作者增删（02 §11、02 §6）", () => {
  const prefix = createPrefix("collaborators");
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

  it("发起人新增协作者：上限内成功，通知被添加者与 outbox 同事务", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-add`);
    const deps = makeDeps(db);
    const mrId = await createPendingMr(db, scenario, deps);
    const outboxBefore = (await projectOutboxRows(db, scenario.projectId)).length;

    const result = await addCollaborator(
      scenario.authorId,
      scenario.projectId,
      mrId,
      { targetUserId: scenario.authorPeerId },
      deps,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe(Status.PendingAssignment);
    expect(result.roundNumber).toBe(1);
    expect(result.collaboratorIds).toEqual([scenario.authorPeerId]);
    expect(await collaboratorIdsOf(db, mrId)).toEqual([scenario.authorPeerId]);
    expect(await notificationRecipients(db, scenario.projectId, Event.CollaboratorAdded)).toEqual([
      scenario.authorPeerId,
    ]);
    expect(await visibleEventTypes(db, scenario.authorPeerId, scenario.projectId)).toContain(
      Event.CollaboratorAdded,
    );
    expect((await projectOutboxRows(db, scenario.projectId)).length).toBe(outboxBefore + 1);
    const outboxRows = await projectOutboxRows(db, scenario.projectId);
    for (const row of outboxRows) {
      expect(validateNotificationPayload(row.payload)).toEqual({
        ok: true,
        forbiddenPaths: [],
        unknownPaths: [],
      });
    }
  });

  it("协作者上限 3：第 4 人返回 collaborator_invalid 且关系不变", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-cap`);
    const deps = makeDeps(db);
    const mrId = await createPendingMr(db, scenario, deps);
    const candidates = [scenario.authorPeerId, scenario.authorPeer2Id, scenario.authorPeer3Id];
    for (const candidate of candidates) {
      await mustOk(
        addCollaborator(
          scenario.authorId,
          scenario.projectId,
          mrId,
          { targetUserId: candidate },
          deps,
        ),
      );
    }
    expect(await collaboratorIdsOf(db, mrId)).toEqual(candidates);

    expect(
      await addCollaborator(
        scenario.authorId,
        scenario.projectId,
        mrId,
        { targetUserId: scenario.authorPeer4Id },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.CollaboratorInvalid });
    expect(await collaboratorIdsOf(db, mrId)).toEqual(candidates);
  });

  it("协作者非法：非 AUTHOR / OWNER / 发起人 / assignee / 非成员 / 缺参数", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-invalid`);
    const deps = makeDeps(db);
    const mrId = await createPendingMr(db, scenario, deps);

    const invalidCandidates: readonly (string | undefined)[] = [
      scenario.reviewerId,
      scenario.ownerId,
      scenario.authorId,
      scenario.outsiderId,
      undefined,
    ];
    for (const candidate of invalidCandidates) {
      const input = candidate === undefined ? {} : { targetUserId: candidate };
      expect(
        await addCollaborator(scenario.authorId, scenario.projectId, mrId, input, deps),
      ).toEqual({ ok: false, code: ErrorCodes.CollaboratorInvalid });
    }

    // 指派后，当前 assignee 也不得被添加为协作者（不变量 4）。
    await mustOk(
      assignMr(
        scenario.ownerId,
        scenario.projectId,
        mrId,
        { assigneeCandidateId: scenario.authorPeerId },
        deps,
      ),
    );
    expect(
      await addCollaborator(
        scenario.authorId,
        scenario.projectId,
        mrId,
        { targetUserId: scenario.authorPeerId },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.CollaboratorInvalid });

    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(Status.InReviewAwaitingReviewer);
    expect(row?.assigneeId).toBe(scenario.authorPeerId);
    expect(await collaboratorIdsOf(db, mrId)).toEqual([]);
    expect(await notificationRecipients(db, scenario.projectId, Event.CollaboratorAdded)).toEqual(
      [],
    );
  });

  it("仅发起人可增删：非发起人返回 forbidden，关系保持不变", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-forbidden`);
    const deps = makeDeps(db);
    const mrId = await createPendingMr(db, scenario, deps);

    expect(
      await addCollaborator(
        scenario.ownerId,
        scenario.projectId,
        mrId,
        { targetUserId: scenario.authorPeerId },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.Forbidden });
    expect(
      await addCollaborator(
        scenario.reviewerId,
        scenario.projectId,
        mrId,
        { targetUserId: scenario.authorPeerId },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.NotFound });

    await mustOk(
      addCollaborator(
        scenario.authorId,
        scenario.projectId,
        mrId,
        { targetUserId: scenario.authorPeerId },
        deps,
      ),
    );
    expect(
      await removeCollaborator(
        scenario.ownerId,
        scenario.projectId,
        mrId,
        { targetUserId: scenario.authorPeerId },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.Forbidden });
    expect(await collaboratorIdsOf(db, mrId)).toEqual([scenario.authorPeerId]);
  });

  it("发起人移除协作者：关系删除，被移除者 404，通知失效与新增都符合事件谓词", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-remove`);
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
    expect(
      (await getMrDetail(scenario.authorPeerId, scenario.projectId, mrId, { executor: db })).status,
    ).toBe(Status.PendingAssignment);
    expect(await visibleEventTypes(db, scenario.authorPeerId, scenario.projectId)).toContain(
      Event.CollaboratorAdded,
    );

    const result = await removeCollaborator(
      scenario.authorId,
      scenario.projectId,
      mrId,
      { targetUserId: scenario.authorPeerId },
      deps,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.collaboratorIds).toEqual([]);
    expect(await collaboratorIdsOf(db, mrId)).toEqual([]);
    expect(await notificationRecipients(db, scenario.projectId, Event.CollaboratorRemoved)).toEqual(
      [scenario.authorPeerId],
    );
    expect(await visibleEventTypes(db, scenario.authorPeerId, scenario.projectId)).toContain(
      Event.CollaboratorRemoved,
    );
    expect(await visibleEventTypes(db, scenario.authorPeerId, scenario.projectId)).not.toContain(
      Event.CollaboratorAdded,
    );
    expect(
      await rejectionCode(() =>
        getMrDetail(scenario.authorPeerId, scenario.projectId, mrId, { executor: db }),
      ),
    ).toBe(ErrorCodes.NotFound);

    expect(
      await removeCollaborator(
        scenario.authorId,
        scenario.projectId,
        mrId,
        { targetUserId: scenario.authorPeerId },
        deps,
      ),
    ).toEqual({ ok: false, code: ErrorCodes.CollaboratorInvalid });
    expect(await removeCollaborator(scenario.authorId, scenario.projectId, mrId, {}, deps)).toEqual(
      { ok: false, code: ErrorCodes.CollaboratorInvalid },
    );
  });

  it("outbox op_id 幂等：同一调用方 opId 重放不产生第二条 outbox 行", async () => {
    const db = database().db;
    const scenario = await seedScenario(db, `${prefix}-opid`);
    const deps = makeDeps(db);
    const mrId = await createPendingMr(db, scenario, deps);
    const peer = scenario.authorPeerId;

    await mustOk(
      addCollaborator(
        scenario.authorId,
        scenario.projectId,
        mrId,
        { targetUserId: peer, opId: "same-op" },
        deps,
      ),
    );
    await mustOk(
      removeCollaborator(
        scenario.authorId,
        scenario.projectId,
        mrId,
        { targetUserId: peer, opId: "remove-op" },
        deps,
      ),
    );
    await mustOk(
      addCollaborator(
        scenario.authorId,
        scenario.projectId,
        mrId,
        { targetUserId: peer, opId: "same-op" },
        deps,
      ),
    );

    const notifications = await projectNotifications(db, scenario.projectId);
    expect(notifications.filter((row) => row.eventType === Event.CollaboratorAdded)).toHaveLength(
      2,
    );
    expect(notifications.filter((row) => row.eventType === Event.CollaboratorRemoved)).toHaveLength(
      1,
    );
    const outbox = await projectOutboxRows(db, scenario.projectId);
    const addedOps = outbox.filter((row) => row.payload.event_type === Event.CollaboratorAdded);
    const removedOps = outbox.filter((row) => row.payload.event_type === Event.CollaboratorRemoved);
    expect(addedOps).toHaveLength(1);
    expect(removedOps).toHaveLength(1);
  });
});
