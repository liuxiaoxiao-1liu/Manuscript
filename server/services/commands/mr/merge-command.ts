/**
 * 合并命令 T10 / T11：严格按 02 §5 四步执行（幂等 → 状态复检 → 锚点/CAS → 条件 UPDATE 重试）。
 *
 * 锁序固定为 项目行 → MR 行 → 主干行；事务内只做数据库写入与通知 outbox（02 §5、§6、07 §8.2）。
 */
import { actorOf, ErrorCodes, MAX_MERGE_RETRIES, planMerge } from "@server/domain";
import type { ProjectSnapshot } from "@server/domain";
import type { LockTracker, Transaction } from "@server/repositories";
import { claimMergeIdempotency, createLockTracker, lockMainHead } from "@server/repositories";

import type { LockedMr } from "./context";
import { lockMrSnapshot, lockProjectSnapshot } from "./context";
import { loadApprovedConflict } from "./merge-content";
import { handleCompleted, handleDuplicate, handleRejected } from "./merge-outcome";
import {
  buildContext,
  failure,
  MergeFailureSignal,
  MergeRetrySignal,
  settleClaim,
  toSuccess,
} from "./merge-runtime";
import type { MergeRunContext } from "./merge-runtime";
import type { MergeMrInput, MergeMrResult } from "./merge-types";
import { mainOf } from "./runtime";
import type { MrCommandDeps } from "./types";

async function continueClaimed(
  context: MergeRunContext,
  transaction: Transaction,
  args: {
    readonly project: ProjectSnapshot;
    readonly locked: LockedMr;
    readonly tracker: LockTracker;
    readonly attempt: number;
  },
): Promise<MergeMrResult> {
  const conflict = await loadApprovedConflict(transaction, {
    projectId: context.projectId,
    currentSeq: args.project.mainRevisionSeq,
    currentToken: args.project.mainRevisionToken,
    mr: args.locked.snapshot,
  });
  const decision = planMerge({
    project: args.project,
    mr: args.locked.snapshot,
    actor: actorOf(context.actorId),
    now: context.now.toISOString(),
    expectedMainRevisionToken: context.expectedToken,
    clientRequestId: context.clientRequestId,
    main: mainOf(args.project),
    conflict: conflict.probe,
    nextMainRevisionToken: context.newId("main-revision-token"),
    replay: null,
    attempt: args.attempt,
    conditionalUpdateAffectedRows: null,
  });
  if (decision.outcome === "replayed") {
    await settleClaim(transaction, context, decision.result);
    return toSuccess(context, decision.result);
  }
  if (decision.outcome === "completed") {
    return handleCompleted(context, transaction, { ...args, decision, conflict });
  }
  if (decision.outcome === "rejected") {
    return handleRejected(context, transaction, { ...args, decision });
  }
  throw new MergeRetrySignal();
}

async function executeMergeAttempt(
  context: MergeRunContext,
  transaction: Transaction,
  attempt: number,
): Promise<MergeMrResult> {
  const tracker = createLockTracker();
  const project = await lockProjectSnapshot(transaction, context.projectId, tracker);
  if (project === null) {
    throw new MergeFailureSignal(failure(ErrorCodes.NotFound));
  }
  const locked = await lockMrSnapshot(transaction, context.projectId, context.mrId, tracker);
  if (locked === null) {
    throw new MergeFailureSignal(failure(ErrorCodes.NotFound));
  }
  const claim = await claimMergeIdempotency(transaction, {
    mrId: context.mrId,
    clientRequestId: context.clientRequestId,
  });
  if (claim.status === "duplicate") {
    return handleDuplicate(context, project, locked, claim.result);
  }
  await lockMainHead(transaction, context.projectId, tracker);
  return continueClaimed(context, transaction, { project, locked, tracker, attempt });
}

/** T10 / T11：合并入口，四步顺序不可调（02 §5）。 */
export async function mergeMr(
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: MergeMrInput = {},
  deps: MrCommandDeps = {},
): Promise<MergeMrResult> {
  const clientRequestId = input.clientRequestId ?? input.opId ?? "";
  if (clientRequestId === "") {
    return failure(ErrorCodes.InvalidRequest);
  }
  const context = buildContext(actorId, projectId, mrId, input, clientRequestId, deps);
  for (let attempt = 0; attempt <= MAX_MERGE_RETRIES; attempt += 1) {
    try {
      return await context.db.transaction((transaction) =>
        executeMergeAttempt(context, transaction, attempt),
      );
    } catch (error) {
      if (error instanceof MergeRetrySignal) {
        if (attempt < MAX_MERGE_RETRIES) {
          continue;
        }
        return failure(ErrorCodes.InvalidTransition, error.status);
      }
      if (error instanceof MergeFailureSignal) {
        return error.failure;
      }
      throw error;
    }
  }
  return failure(ErrorCodes.InvalidTransition);
}
