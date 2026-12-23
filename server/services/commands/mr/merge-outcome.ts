/**
 * 合并决策的落库处理：幂等重放、合并成功、拒绝路径（T8 / T16a 状态修正）。
 */
import { actorOf, buildMergedSnapshot, ErrorCodes, planMerge, Status } from "@server/domain";
import type { ContentSnapshot } from "@server/domain/content-snapshot";
import type { MergeDecision, MergeResult, ProjectSnapshot } from "@server/domain";
import type { LockTracker, Transaction } from "@server/repositories";
import {
  appendMainRevisionWithSnapshot,
  applyTombstoneStates,
  transitionStatus,
} from "@server/repositories";

import type { LockedMr } from "./context";
import type { ConflictSnapshots } from "./merge-content";
import {
  mergeSnapshotToJson,
  parseMergeResult,
  persistMergeStateChange,
  publishMergePlans,
  releaseMergeIdempotencyClaim,
} from "./merge-persist";
import {
  emptyProbe,
  failure,
  failureFromCode,
  failureWithToken,
  MergeFailureSignal,
  resultFromSnapshot,
  retryOrInvalid,
  settleClaim,
  toSuccess,
} from "./merge-runtime";
import type { MergeRunContext } from "./merge-runtime";
import type { MergeMrResult } from "./merge-types";
import { mainOf } from "./runtime";

type CompletedDecision = Extract<MergeDecision, { readonly outcome: "completed" }>;
type RejectedDecision = Extract<MergeDecision, { readonly outcome: "rejected" }>;

export async function handleDuplicate(
  context: MergeRunContext,
  project: ProjectSnapshot,
  locked: LockedMr,
  stored: Record<string, unknown>,
): Promise<MergeMrResult> {
  const parsed = parseMergeResult(stored) ?? resultFromSnapshot(locked.snapshot.mergeSnapshot);
  if (parsed === null) {
    throw new MergeFailureSignal(failure(ErrorCodes.InvalidTransition, locked.snapshot.status));
  }
  const decision = planMerge({
    project,
    mr: locked.snapshot,
    actor: actorOf(context.actorId),
    now: context.now.toISOString(),
    expectedMainRevisionToken: context.expectedToken,
    clientRequestId: context.clientRequestId,
    main: mainOf(project),
    conflict: emptyProbe(project.mainRevisionToken),
    nextMainRevisionToken: "",
    replay: { clientRequestId: context.clientRequestId, result: parsed },
    attempt: 0,
    conditionalUpdateAffectedRows: null,
  });
  if (decision.outcome === "replayed") {
    return toSuccess(context, decision.result);
  }
  if (decision.outcome === "rejected") {
    throw new MergeFailureSignal(
      failureFromCode(decision.code, null, project, locked.snapshot.status),
    );
  }
  throw new Error("幂等重放不应继续执行写路径");
}

async function appendMergedRevision(
  transaction: Transaction,
  context: MergeRunContext,
  project: ProjectSnapshot,
  result: MergeResult,
  snapshot: ContentSnapshot,
  tracker: LockTracker,
): Promise<void> {
  const appended = await appendMainRevisionWithSnapshot(
    transaction,
    {
      projectId: context.projectId,
      expectedSeq: project.mainRevisionSeq,
      expectedToken: project.mainRevisionToken,
      nextToken: result.mainRevisionToken,
      snapshot,
    },
    tracker,
  );
  if (!appended.ok) {
    if (appended.code === ErrorCodes.MainAdvanced) {
      throw new MergeFailureSignal(
        failureWithToken(
          appended.code,
          appended.currentMainRevisionToken ?? project.mainRevisionToken,
        ),
      );
    }
    throw new MergeFailureSignal(failure(appended.code));
  }
  await applyTombstoneStates(transaction, {
    projectId: context.projectId,
    states: snapshot.entries.map((entry) => ({
      paragraphId: entry.paragraphId,
      isTombstone: entry.isTombstone,
    })),
  });
}

async function markMrMerged(
  transaction: Transaction,
  locked: LockedMr,
  result: MergeResult,
  attempt: number,
): Promise<void> {
  const affected = await transitionStatus(transaction, {
    mrId: locked.row.id,
    expectedStatus: locked.row.status,
    expectedRoundNumber: locked.row.roundNumber,
    next: {
      status: Status.Merged,
      mergeSnapshot: mergeSnapshotToJson(result.mergeSnapshot),
    },
  });
  if (affected !== 1) {
    throw retryOrInvalid(attempt, locked.row.status);
  }
}

export async function handleCompleted(
  context: MergeRunContext,
  transaction: Transaction,
  args: {
    readonly project: ProjectSnapshot;
    readonly locked: LockedMr;
    readonly tracker: LockTracker;
    readonly decision: CompletedDecision;
    readonly conflict: ConflictSnapshots;
    readonly attempt: number;
  },
): Promise<MergeMrResult> {
  const result = args.decision.result;
  const mergedSnapshot = buildMergedSnapshot(args.conflict.triple);
  await appendMergedRevision(
    transaction,
    context,
    args.project,
    result,
    mergedSnapshot,
    args.tracker,
  );
  await markMrMerged(transaction, args.locked, result, args.attempt);
  await publishMergePlans({
    transaction,
    publisher: context.publisher,
    plans: args.decision.notifications,
    projectId: context.projectId,
    mrId: context.mrId,
    actorId: context.actorId,
    now: context.now,
    action: "merge",
    opId: context.opId,
  });
  await settleClaim(transaction, context, result);
  return toSuccess(context, result);
}

export async function handleRejected(
  context: MergeRunContext,
  transaction: Transaction,
  args: {
    readonly project: ProjectSnapshot;
    readonly locked: LockedMr;
    readonly decision: RejectedDecision;
    readonly attempt: number;
  },
): Promise<MergeMrResult> {
  const { decision, locked, project } = args;
  if (decision.state === null) {
    // 抛出即回滚本事务，幂等占位随 INSERT 一起回滚（失败结果不落幂等表）。
    throw new MergeFailureSignal(
      failureFromCode(decision.code, null, project, locked.snapshot.status),
    );
  }
  const affected = await persistMergeStateChange({
    transaction,
    mrId: context.mrId,
    expectedStatus: locked.row.status,
    expectedRoundNumber: locked.row.roundNumber,
    state: decision.state,
    branchId: locked.snapshot.branchId,
    project,
  });
  if (affected !== 1) {
    throw retryOrInvalid(args.attempt, locked.snapshot.status);
  }
  await publishMergePlans({
    transaction,
    publisher: context.publisher,
    plans: decision.state.notifications,
    projectId: context.projectId,
    mrId: context.mrId,
    actorId: context.actorId,
    now: context.now,
    action: "merge-state",
    opId: context.opId,
  });
  await releaseMergeIdempotencyClaim(transaction, {
    mrId: context.mrId,
    clientRequestId: context.clientRequestId,
  });
  return failureFromCode(decision.code, decision.state, project, locked.snapshot.status);
}
