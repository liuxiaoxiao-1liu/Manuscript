/**
 * 审阅段合并相关命令：T7 通过、T8 系统复算、T9 解决冲突后重新提交。
 *
 * T7 / T8 的冲突复算必须在主干行锁内完成（02 §3、§5、§2.1.7）；
 * 锁序固定为 项目行 → MR 行 → 主干行（02 §5）。
 */
import { and, asc, eq, isNotNull, ne } from "drizzle-orm";

import { mergeRequests } from "@db/schema";
import type { ErrorCode } from "@contracts/enums";
import { actorOf, evaluateTransition, ErrorCodes, Status } from "@server/domain";
import type { NextMrState, ProjectSnapshot } from "@server/domain";
import type { Executor, LockTracker, Transaction } from "@server/repositories";
import { createLockTracker, getProjectById, lockMainHead } from "@server/repositories";

import type { LockedMr } from "./context";
import { lockMrSnapshot, lockProjectSnapshot } from "./context";
import { loadApprovedConflict, loadReviewConflict } from "./merge-content";
import { publishMergePlans } from "./merge-persist";
import type { ReconciledMrResult, ReconcileApprovedResult } from "./merge-types";
import { applyTransitionDecision } from "./persistence";
import {
  CommandAbort,
  fail,
  mainOf,
  resolveDb,
  resolveNow,
  resolvePublisher,
  success,
  withTransaction,
} from "./runtime";
import { runMrTransition } from "./transition-runner";
import type {
  CommandInput,
  MrCommandDeps,
  MrCommandResult,
  MrCommandSuccess,
  NotificationPublisher,
} from "./types";

interface ApproveContext {
  readonly actorId: string | null;
  readonly projectId: string;
  readonly mrId: string;
  readonly now: Date;
  readonly publisher: NotificationPublisher;
  readonly opId?: string | undefined;
}

function commandSuccess(
  context: ApproveContext,
  next: NextMrState,
  collaboratorIds: readonly string[],
): MrCommandSuccess {
  return success({
    projectId: context.projectId,
    mrId: context.mrId,
    status: next.status,
    roundNumber: next.roundNumber,
    assigneeId: next.assigneeId,
    approvedBaseToken: next.approvedBaseToken,
    wasSelfReview: next.wasSelfReview,
    closeReason: next.closeReason,
    collaboratorIds,
  });
}

async function approveInTransaction(
  transaction: Transaction,
  context: ApproveContext,
  project: ProjectSnapshot,
  locked: LockedMr,
  tracker: LockTracker,
): Promise<MrCommandResult> {
  await lockMainHead(transaction, context.projectId, tracker);
  const conflict = await loadReviewConflict(transaction, {
    projectId: context.projectId,
    currentSeq: project.mainRevisionSeq,
    currentToken: project.mainRevisionToken,
    mr: locked.snapshot,
  });
  const decision = evaluateTransition("T7", {
    project,
    mr: locked.snapshot,
    actor: actorOf(context.actorId),
    now: context.now.toISOString(),
    main: mainOf(project),
    conflict: conflict.probe,
    params: {},
  });
  if (!decision.allowed || decision.next === null) {
    return fail(decision.code ?? ErrorCodes.InvalidTransition, locked.snapshot.status);
  }
  const next = await applyTransitionDecision({ transaction, locked, decision, project });
  await publishMergePlans({
    transaction,
    publisher: context.publisher,
    plans: decision.notifications,
    projectId: context.projectId,
    mrId: context.mrId,
    actorId: context.actorId,
    now: context.now,
    action: "approve",
    opId: context.opId,
  });
  return commandSuccess(context, next, locked.snapshot.collaboratorIds);
}

/** T7：审稿人通过；主干行锁内按 base/current/head 复算段落交集。 */
export async function approveMr(
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: CommandInput = {},
  deps: MrCommandDeps = {},
): Promise<MrCommandResult> {
  const context: ApproveContext = {
    actorId,
    projectId,
    mrId,
    now: resolveNow(deps),
    publisher: resolvePublisher(deps),
    opId: input.opId,
  };
  const db = resolveDb(deps);
  return withTransaction(db, async (transaction) => {
    const tracker = createLockTracker();
    const project = await lockProjectSnapshot(transaction, projectId, tracker);
    if (project === null) {
      return fail(ErrorCodes.NotFound);
    }
    const locked = await lockMrSnapshot(transaction, projectId, mrId, tracker);
    if (locked === null) {
      return fail(ErrorCodes.NotFound);
    }
    const approved = await approveInTransaction(transaction, context, project, locked, tracker);
    return approved;
  });
}

/** T9：仅发起人可解决冲突并重新提交；守卫、作废轮次与通知由领域层决策。 */
export function resolveConflict(
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: CommandInput = {},
  deps: MrCommandDeps = {},
): Promise<MrCommandResult> {
  return runMrTransition({
    transition: "T9",
    action: "resolve-conflict",
    actorId,
    projectId,
    mrId,
    input,
    deps,
  });
}

interface CandidateRef {
  readonly projectId: string;
  readonly mrId: string;
}

const CANDIDATE_SCAN_LIMIT = 500;

async function listCandidates(
  executor: Executor,
  projectId: string | null,
): Promise<
  | { readonly ok: true; readonly candidates: readonly CandidateRef[] }
  | { readonly ok: false; readonly code: ErrorCode }
> {
  if (projectId === null) {
    // 全库扫描路径仅供运维/测试兜底：限量 + 稳定排序，避免一次性把全部候选拉进内存。
    const rows = await executor
      .selectDistinct({ projectId: mergeRequests.projectId, id: mergeRequests.id })
      .from(mergeRequests)
      .where(
        and(
          eq(mergeRequests.status, Status.ApprovedPendingMerge),
          isNotNull(mergeRequests.approvedBaseToken),
        ),
      )
      .orderBy(asc(mergeRequests.id))
      .limit(CANDIDATE_SCAN_LIMIT);
    return {
      ok: true,
      candidates: rows.map((row) => ({ projectId: row.projectId, mrId: row.id })),
    };
  }
  const project = await getProjectById(executor, projectId);
  if (project === null) {
    return { ok: false, code: ErrorCodes.NotFound };
  }
  // 候选条件下推 SQL：只取锚点非空且落后于当前主干 token 的已通过待合并 MR。
  const rows = await executor
    .select({ id: mergeRequests.id })
    .from(mergeRequests)
    .where(
      and(
        eq(mergeRequests.projectId, projectId),
        eq(mergeRequests.status, Status.ApprovedPendingMerge),
        isNotNull(mergeRequests.approvedBaseToken),
        ne(mergeRequests.approvedBaseToken, project.mainRevisionToken),
      ),
    )
    .orderBy(asc(mergeRequests.id));
  return {
    ok: true,
    candidates: rows.map((row) => ({ projectId, mrId: row.id })),
  };
}

interface ReconcileContext {
  readonly now: Date;
  readonly publisher: NotificationPublisher;
}

async function applyReconcileT8(
  transaction: Transaction,
  ref: CandidateRef,
  context: ReconcileContext,
  project: ProjectSnapshot,
  locked: LockedMr,
  tracker: LockTracker,
): Promise<ReconciledMrResult | null> {
  await lockMainHead(transaction, ref.projectId, tracker);
  const conflict = await loadApprovedConflict(transaction, {
    projectId: ref.projectId,
    currentSeq: project.mainRevisionSeq,
    currentToken: project.mainRevisionToken,
    mr: locked.snapshot,
  });
  const decision = evaluateTransition("T8", {
    project,
    mr: locked.snapshot,
    actor: actorOf(null),
    now: context.now.toISOString(),
    main: mainOf(project),
    conflict: conflict.probe,
    params: {},
  });
  if (!decision.allowed || decision.next === null) {
    return null;
  }
  const next = await applyTransitionDecision({ transaction, locked, decision, project });
  await publishMergePlans({
    transaction,
    publisher: context.publisher,
    plans: decision.notifications,
    projectId: ref.projectId,
    mrId: ref.mrId,
    actorId: null,
    now: context.now,
    action: "reconcile-approved",
  });
  return {
    mrId: ref.mrId,
    status: next.status,
    roundNumber: next.roundNumber,
    approvedBaseToken: next.approvedBaseToken,
    conflict: next.status === Status.ApprovedConflicted,
  };
}

async function reconcileInTransaction(
  transaction: Transaction,
  ref: CandidateRef,
  context: ReconcileContext,
): Promise<ReconciledMrResult | null> {
  const tracker = createLockTracker();
  const project = await lockProjectSnapshot(transaction, ref.projectId, tracker);
  if (project === null) {
    return null;
  }
  const locked = await lockMrSnapshot(transaction, ref.projectId, ref.mrId, tracker);
  if (locked === null) {
    return null;
  }
  const mr = locked.snapshot;
  if (
    mr.status !== Status.ApprovedPendingMerge ||
    mr.approvedBaseToken === null ||
    mr.approvedBaseToken === project.mainRevisionToken
  ) {
    return null;
  }
  return applyReconcileT8(transaction, ref, context, project, locked, tracker);
}

async function reconcileCandidate(
  ref: CandidateRef,
  context: ReconcileContext,
  db: ReturnType<typeof resolveDb>,
): Promise<ReconciledMrResult | null> {
  try {
    return await db.transaction((transaction) => reconcileInTransaction(transaction, ref, context));
  } catch (error) {
    if (error instanceof CommandAbort) {
      return null;
    }
    throw error;
  }
}

/**
 * T8：系统扫描已通过待合并的 MR；候选 = 锚点非空且落后于当前主干 token。
 * 逐条在自己的事务与主干行锁内复算，互不阻塞。
 */
export async function reconcileApproved(
  projectId: string | null,
  deps: MrCommandDeps = {},
): Promise<ReconcileApprovedResult> {
  const db = resolveDb(deps);
  const context: ReconcileContext = {
    now: resolveNow(deps),
    publisher: resolvePublisher(deps),
  };
  const listed = await listCandidates(db, projectId);
  if (!listed.ok) {
    return listed;
  }
  const results: ReconciledMrResult[] = [];
  for (const candidate of listed.candidates) {
    const result = await reconcileCandidate(candidate, context, db);
    if (result !== null) {
      results.push(result);
    }
  }
  return { ok: true, results };
}
