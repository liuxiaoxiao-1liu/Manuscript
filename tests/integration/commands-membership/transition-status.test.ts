/**
 * 成员序列条件 UPDATE 失败时，invalid_transition 必须携带当前 MR 状态（01 §7、02 §4）。
 *
 * 用真实库构造「期望状态已过期」的落库场景：条件 UPDATE 影响 0 行，错误信封应回传
 * 行内真实状态，而不是过期快照里的期望状态。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { MR_STATUS } from "@contracts/enums";
import { CloseReasons, Status } from "@server/domain";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { createLockTracker } from "@server/repositories";
import { lockProjectSnapshot } from "@server/services/commands/mr/context";
import { persistPlannedTransitions } from "@server/services/commands/membership/sequence-persist";
import type { PlannedTransition } from "@server/services/commands/membership/sequence";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  cleanupCommandPrefix,
  createCommandPrefix,
  seedBranch,
  seedMr,
  seedProject,
} from "./support/fixtures";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const PENDING = MR_STATUS[0];
const IN_REVIEW = MR_STATUS[1];

suite("成员序列 invalid_transition 错误状态回传（01 §7）", () => {
  const prefix = createCommandPrefix("transition-status");
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    await cleanupCommandPrefix(handle.db, prefix);
  }, 30_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupCommandPrefix(handle.db, prefix);
      await handle.pool.end();
    }
  }, 30_000);

  it("条件 UPDATE 影响 0 行时，HttpBoundaryError.status 等于 MR 当前状态", async () => {
    const db = database().db;
    const scenario = await seedProject(db, prefix, {
      includeAuthor: true,
      includeReviewer: true,
    });
    const branchId = `${prefix}-branch`;
    await seedBranch(db, {
      id: branchId,
      projectId: scenario.projectId,
      ownerId: scenario.authorId,
    });
    const mrId = `${prefix}-mr`;
    await seedMr(db, {
      id: mrId,
      projectId: scenario.projectId,
      authorId: scenario.authorId,
      branchId,
      status: PENDING,
      roundNumber: 1,
    });

    const planned: PlannedTransition = {
      mrId,
      // 故意使用过期期望状态：行内当前状态仍是 pending_assignment。
      expectedStatus: IN_REVIEW,
      expectedRoundNumber: 1,
      decision: {
        transition: "T17",
        allowed: true,
        code: null,
        next: {
          status: Status.Closed,
          assigneeId: null,
          roundNumber: 1,
          approvedBaseToken: null,
          wasSelfReview: false,
          closeReason: CloseReasons.SystemClosed,
          mergeSnapshot: null,
        },
        effects: [],
        notifications: [],
      },
    };

    let captured: unknown;
    try {
      await db.transaction(async (transaction) => {
        const project = await lockProjectSnapshot(
          transaction,
          scenario.projectId,
          createLockTracker(),
        );
        if (project === null) {
          throw new Error("项目快照加载失败");
        }
        await persistPlannedTransitions(transaction, { project, mrs: [] }, [planned]);
      });
    } catch (error) {
      captured = error;
    }

    expect(captured).toBeInstanceOf(HttpBoundaryError);
    const boundary = captured as HttpBoundaryError;
    expect(boundary.code).toBe(ERROR_CODES.invalid_transition);
    expect(boundary.status).toBe(PENDING);
  });
});
