import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import {
  APPROVED_PENDING_MERGE,
  MAIN_ADVANCED,
  MERGED,
  appendMainRevision,
  claimMergeIdempotency,
  createLockTracker,
  getMr,
  getMrForUpdate,
  getProjectById,
  lockProject,
  settleMergeIdempotency,
  transitionStatus,
} from "@server/repositories";

import { connectTestDatabase, probeDatabase, reportSkip } from "./support/database";
import { cleanupPrefix, countMainRevisions, createPrefix, seedMrFixture } from "./support/fixtures";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

interface MergeAttempt {
  readonly advanced: boolean;
  readonly result: Record<string, unknown>;
}

suite("合并幂等：INSERT 优先，落败方读首次结果（02 §5 ③ 第 3 条）", () => {
  const prefix = createPrefix("merge-idem");
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    await cleanupPrefix(handle.db, prefix);
  });

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupPrefix(handle.db, prefix);
      await handle.pool.end();
    }
  });

  // 按 02 §5 的锁序手动串起来：项目行 → MR 行 → 主干行，主干追加在最后一步。
  async function mergeAttempt(
    fixture: {
      readonly projectId: string;
      readonly mrId: string;
      readonly initialMainToken: string;
    },
    requestId: string,
    nextToken: string,
  ): Promise<MergeAttempt> {
    const tracker = createLockTracker();
    return database().db.transaction(async (tx) => {
      const claim = await claimMergeIdempotency(tx, {
        mrId: fixture.mrId,
        clientRequestId: requestId,
      });
      if (claim.status === "duplicate") {
        return { advanced: false, result: claim.result };
      }

      await lockProject(tx, fixture.projectId, tracker);
      const locked = await getMrForUpdate(tx, fixture.mrId, tracker);
      if (locked === null) {
        throw new Error(`MR 行锁未读到行：${fixture.mrId}`);
      }
      const appended = await appendMainRevision(
        tx,
        {
          projectId: fixture.projectId,
          expectedSeq: 0,
          expectedToken: fixture.initialMainToken,
          nextToken,
        },
        tracker,
      );
      if (!appended.ok) {
        throw new Error(`主干追加失败：${appended.code}`);
      }
      const affected = await transitionStatus(tx, {
        mrId: fixture.mrId,
        expectedStatus: locked.status,
        expectedRoundNumber: locked.roundNumber,
        next: { status: MERGED, mergeSnapshot: { versionNo: appended.value.versionNo } },
      });
      if (affected === 0) {
        throw new Error("状态迁移未生效");
      }

      const result: Record<string, unknown> = {
        status: MERGED,
        versionNo: appended.value.versionNo,
        mainRevisionToken: appended.value.token,
      };
      await settleMergeIdempotency(tx, {
        mrId: fixture.mrId,
        clientRequestId: requestId,
        result,
      });
      return { advanced: true, result };
    });
  }

  it("同一 client_request_id 并发提交只推进一次主干，落败方拿到首次结果", async () => {
    const fixture = await seedMrFixture(database().db, {
      prefix: `${prefix}-concurrent`,
      status: APPROVED_PENDING_MERGE,
    });
    const requestId = `${prefix}-concurrent-request`;
    const nextToken = `${prefix}-concurrent-token-1`;

    const outcomes = await Promise.all([
      mergeAttempt(fixture, requestId, nextToken),
      mergeAttempt(fixture, requestId, nextToken),
    ]);

    expect(outcomes.filter((outcome) => outcome.advanced)).toHaveLength(1);
    expect(outcomes[0]?.result).toEqual(outcomes[1]?.result);
    expect(await countMainRevisions(database().db, fixture.projectId)).toBe(1);

    const project = await getProjectById(database().db, fixture.projectId);
    expect(project?.mainRevisionSeq).toBe(1);
    expect(project?.mainRevisionToken).toBe(nextToken);

    const mr = await getMr(database().db, fixture.mrId);
    expect(mr?.status).toBe(MERGED);
  });

  it("顺序重放同一 client_request_id 不再推进主干", async () => {
    const fixture = await seedMrFixture(database().db, {
      prefix: `${prefix}-replay`,
      status: APPROVED_PENDING_MERGE,
    });
    const requestId = `${prefix}-replay-request`;
    const first = await mergeAttempt(fixture, requestId, `${prefix}-replay-token-1`);
    const second = await mergeAttempt(fixture, requestId, `${prefix}-replay-token-2`);

    expect(first.advanced).toBe(true);
    expect(second.advanced).toBe(false);
    expect(second.result).toEqual(first.result);
    expect(await countMainRevisions(database().db, fixture.projectId)).toBe(1);
  });

  it("不同 client_request_id 再次合并时，主干 CAS 拒绝第二次推进", async () => {
    const fixture = await seedMrFixture(database().db, {
      prefix: `${prefix}-cas`,
      status: APPROVED_PENDING_MERGE,
    });
    await mergeAttempt(fixture, `${prefix}-cas-request-1`, `${prefix}-cas-token-1`);

    const outcome = await database().db.transaction(async (tx) =>
      appendMainRevision(tx, {
        projectId: fixture.projectId,
        expectedSeq: 0,
        expectedToken: fixture.initialMainToken,
        nextToken: `${prefix}-cas-token-2`,
      }),
    );

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.code).toBe(MAIN_ADVANCED);
      expect(outcome.currentMainRevisionToken).toBe(`${prefix}-cas-token-1`);
    }
    expect(await countMainRevisions(database().db, fixture.projectId)).toBe(1);
  });
});
