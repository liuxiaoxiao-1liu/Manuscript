/**
 * 成员变化建轮带基线（02 §2.1.2、§2.1.7、§3 T16a/T18、05 §3.2 C5）。
 *
 * 覆盖 T18（审稿人被移除）与 T16a（成员增加导致自审失效）建出的新轮次带
 * baseRevisionInternal / headRevisionInternal，随后 T7 复算与冲突面板能产出同段落冲突。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { mergeRequestRounds } from "@db/schema";
import { and, eq } from "drizzle-orm";

import { Status } from "@server/domain";
import { getConflictPanelForAuthor, getConflictPanelForOwner } from "@server/services";
import {
  acceptInvitation,
  createInvitation,
  removeMember,
} from "@server/services/commands/membership";
import { approveMr, assignMr } from "@server/services/commands/mr";
import type { MrCommandDeps } from "@server/services/commands/mr";

import {
  acquireContentSerializationLock,
  activeEntry,
  allocateParagraphs,
  cleanupMergePrefix,
  connectMergeDatabase,
  mrRow,
  seedBranchCommit,
  seedMainRevision,
  seedMergeMr,
  seedMergeScenario,
  snapshotOf,
  TEST_NOW,
} from "../commands-merge/support";
import { probeDatabase, reportSkip } from "../support/database";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

async function roundRow(
  handle: DatabaseHandle,
  mrId: string,
  roundNumber: number,
): Promise<{
  readonly baseRevisionInternal: string | null;
  readonly headRevisionInternal: string | null;
  readonly voidedAt: Date | null;
  readonly voidedByEvent: string | null;
} | null> {
  const rows = await handle.db
    .select({
      baseRevisionInternal: mergeRequestRounds.baseRevisionInternal,
      headRevisionInternal: mergeRequestRounds.headRevisionInternal,
      voidedAt: mergeRequestRounds.voidedAt,
      voidedByEvent: mergeRequestRounds.voidedByEvent,
    })
    .from(mergeRequestRounds)
    .where(and(eq(mergeRequestRounds.mrId, mrId), eq(mergeRequestRounds.roundNumber, roundNumber)))
    .limit(1);
  return rows[0] ?? null;
}

suite("成员变化建轮带基线：T18 / T16a 后 T7 复算与冲突面板", () => {
  const prefixes: string[] = [];
  let subSeq = 0;
  let handle: DatabaseHandle | undefined;
  let release: (() => Promise<void>) | undefined;

  const nextSubPrefix = (label: string): string => {
    subSeq += 1;
    return `it-cmd-membership-${label}-round-${String(subSeq)}`;
  };

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectMergeDatabase(probe.available ? probe.url : "");
    release = await acquireContentSerializationLock(handle);
  }, 30_000);

  afterAll(async () => {
    if (handle !== undefined) {
      for (const prefix of prefixes) {
        await cleanupMergePrefix(handle, prefix);
      }
      await release?.();
      await handle.pool.end();
    }
  }, 60_000);

  it("T18（已通过态审稿人被移除）：新轮次带 base/head，主干推进后 T7 判冲突且面板产出冲突段", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const sub = nextSubPrefix("t18");
    prefixes.push(sub);
    const scenario = await seedMergeScenario(db, sub);
    const [p1] = await allocateParagraphs(db, scenario.projectId, 1);
    if (p1 === undefined) {
      throw new Error("段落 ID 分配失败");
    }
    const token1 = `${sub}-token-1`;
    const token2 = `${sub}-token-2`;
    const commitId = `${sub}-commit-1`;
    await seedMainRevision(db, {
      projectId: scenario.projectId,
      seq: 1,
      token: token1,
      snapshot: snapshotOf([activeEntry(p1, 0, "基线内容")]),
    });
    await seedBranchCommit(db, {
      projectId: scenario.projectId,
      branchId: scenario.branchId,
      commitId,
      seq: 1,
      snapshot: snapshotOf([activeEntry(p1, 0, "分支修改")]),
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

    await removeMember(
      scenario.ownerId,
      {
        projectId: scenario.projectId,
        targetUserId: scenario.reviewerId,
        opId: `${sub}-op-remove-reviewer`,
      },
      deps,
    );

    const oldRound = await roundRow(database(), mrId, 2);
    expect(oldRound?.voidedAt).not.toBeNull();
    expect(oldRound?.voidedByEvent).toBe("T18");
    const newRound = await roundRow(database(), mrId, 3);
    expect(newRound?.baseRevisionInternal).toBe("1");
    expect(newRound?.headRevisionInternal).toBe(commitId);
    expect(newRound?.voidedAt).toBeNull();
    const afterRemoval = await mrRow(db, mrId);
    expect(afterRemoval?.status).toBe(Status.PendingAssignment);
    expect(afterRemoval?.roundNumber).toBe(3);
    expect(afterRemoval?.approvedBaseToken).toBeNull();

    await seedMainRevision(db, {
      projectId: scenario.projectId,
      seq: 2,
      token: token2,
      snapshot: snapshotOf([activeEntry(p1, 0, "主干修改")]),
    });
    const assigned = await assignMr(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      { assigneeCandidateId: scenario.ownerId },
      deps,
    );
    expect(assigned.ok).toBe(true);
    const approved = await approveMr(scenario.ownerId, scenario.projectId, mrId, {}, deps);
    expect(approved.ok).toBe(true);
    if (!approved.ok) {
      return;
    }
    expect(approved.status).toBe(Status.ApprovedConflicted);

    const expectedSegments = [
      { paragraph_id: p1, main_content: "主干修改", branch_content: "分支修改", anchor: 0 },
    ];
    const ownerPanel = await getConflictPanelForOwner(scenario.ownerId, scenario.projectId, mrId, {
      executor: db,
    });
    expect(ownerPanel.conflict_segments).toEqual(expectedSegments);
    const authorPanel = await getConflictPanelForAuthor(
      scenario.authorId,
      scenario.projectId,
      mrId,
      { executor: db },
    );
    expect(authorPanel.conflict_segments).toEqual(expectedSegments);
  });

  it("T16a（邀请接受成员增至 2）：新轮次带 base/head，主干推进后 T7 判冲突且面板产出冲突段", async () => {
    const db = database().db;
    const deps: MrCommandDeps = { db, now: TEST_NOW };
    const sub = nextSubPrefix("t16a");
    prefixes.push(sub);
    const scenario = await seedMergeScenario(db, sub, { solo: true });
    const [p1] = await allocateParagraphs(db, scenario.projectId, 1);
    if (p1 === undefined) {
      throw new Error("段落 ID 分配失败");
    }
    const token1 = `${sub}-token-1`;
    const token2 = `${sub}-token-2`;
    const commitId = `${sub}-commit-1`;
    await seedMainRevision(db, {
      projectId: scenario.projectId,
      seq: 1,
      token: token1,
      snapshot: snapshotOf([activeEntry(p1, 0, "基线内容")]),
    });
    await seedBranchCommit(db, {
      projectId: scenario.projectId,
      branchId: scenario.branchId,
      commitId,
      seq: 1,
      snapshot: snapshotOf([activeEntry(p1, 0, "分支修改")]),
    });
    const mrId = `${sub}-mr`;
    await seedMergeMr(db, {
      id: mrId,
      projectId: scenario.projectId,
      authorId: scenario.ownerId,
      branchId: scenario.branchId,
      status: Status.ApprovedSelf,
      roundNumber: 1,
      assigneeId: null,
      approvedBaseToken: token1,
      wasSelfReview: true,
      baseRevisionInternal: "1",
      headRevisionInternal: commitId,
    });

    const invitation = await createInvitation(
      scenario.ownerId,
      {
        projectId: scenario.projectId,
        role: "AUTHOR",
        identityType: "email",
        normalizedValue: `${scenario.owner2Id}@example.test`,
        expiresInHours: 24,
        opId: `${sub}-op-invite`,
      },
      deps,
    );
    if (invitation.token === null) {
      throw new Error("邀请创建未返回明文令牌");
    }
    await acceptInvitation(
      scenario.owner2Id,
      { token: invitation.token, opId: `${sub}-op-accept` },
      deps,
    );

    const oldRound = await roundRow(database(), mrId, 1);
    expect(oldRound?.voidedAt).not.toBeNull();
    expect(oldRound?.voidedByEvent).toBe("T16a");
    const newRound = await roundRow(database(), mrId, 2);
    expect(newRound?.baseRevisionInternal).toBe("1");
    expect(newRound?.headRevisionInternal).toBe(commitId);
    expect(newRound?.voidedAt).toBeNull();
    const afterAccept = await mrRow(db, mrId);
    expect(afterAccept?.status).toBe(Status.PendingAssignment);
    expect(afterAccept?.roundNumber).toBe(2);
    expect(afterAccept?.approvedBaseToken).toBeNull();

    await seedMainRevision(db, {
      projectId: scenario.projectId,
      seq: 2,
      token: token2,
      snapshot: snapshotOf([activeEntry(p1, 0, "主干修改")]),
    });
    const assigned = await assignMr(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      { assigneeCandidateId: scenario.owner2Id },
      deps,
    );
    expect(assigned.ok).toBe(true);
    const approved = await approveMr(scenario.owner2Id, scenario.projectId, mrId, {}, deps);
    expect(approved.ok).toBe(true);
    if (!approved.ok) {
      return;
    }
    expect(approved.status).toBe(Status.ApprovedConflicted);

    const expectedSegments = [
      { paragraph_id: p1, main_content: "主干修改", branch_content: "分支修改", anchor: 0 },
    ];
    const ownerPanel = await getConflictPanelForOwner(scenario.ownerId, scenario.projectId, mrId, {
      executor: db,
    });
    expect(ownerPanel.conflict_segments).toEqual(expectedSegments);
    const authorPanel = await getConflictPanelForAuthor(
      scenario.ownerId,
      scenario.projectId,
      mrId,
      { executor: db },
    );
    expect(authorPanel.conflict_segments).toEqual(expectedSegments);
  });
});
