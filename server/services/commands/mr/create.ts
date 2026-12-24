/**
 * 创建 MR（T1 / T2）：项目行锁内完成单人未结检查，建 MR + 第 1 轮 + 通知/outbox 同事务。
 *
 * 02 §3 T1/T2、02 §5 锁序、02 §6 通知；T1 发 `mr_created` 给主编，T2 自审无通知。
 */
import { actorOf, createTransitionFor, evaluateTransition } from "@server/domain";
import type { ProjectSnapshot, TransitionDecision } from "@server/domain";
import { ErrorCodes } from "@server/domain";
import { createLockTracker, createMergeRequest } from "@server/repositories";
import type { LockTracker, MergeRequestRow, Transaction } from "@server/repositories";

import {
  createRoundRow,
  loadBranchInProject,
  loadOpenMrSnapshots,
  lockProjectSnapshot,
} from "./context";
import { buildNotificationBatch, publishIfAny } from "./notify";
import {
  fail,
  mainOf,
  opIdBaseOf,
  resolveDb,
  resolveNewId,
  resolveNow,
  resolvePublisher,
  success,
  withTransaction,
} from "./runtime";
import type { CreateMrInput, MrCommandDeps, MrCommandResult, NotificationPublisher } from "./types";

interface CreatePersistArgs {
  readonly transaction: Transaction;
  readonly tracker: LockTracker;
  readonly project: ProjectSnapshot;
  readonly decision: TransitionDecision;
  readonly actorId: string;
  readonly branchId: string;
  readonly now: Date;
  readonly newId: (prefix: string) => string;
  readonly publisher: NotificationPublisher;
  readonly opId: string | undefined;
  readonly projectId: string;
}

interface CreatedMr {
  readonly mrId: string;
  readonly row: MergeRequestRow;
}

async function persistCreatedMr(args: CreatePersistArgs): Promise<CreatedMr> {
  const { transaction, project, decision } = args;
  const next = decision.next;
  if (next === null) {
    throw new Error("创建 MR 的转移决策缺少目标状态");
  }
  const mrId = args.newId(`${args.projectId}-mr`);
  const row = await createMergeRequest(
    transaction,
    {
      id: mrId,
      projectId: args.projectId,
      authorId: args.actorId,
      branchId: args.branchId,
      status: next.status,
      roundNumber: next.roundNumber,
      assigneeId: next.assigneeId,
      approvedBaseToken: next.approvedBaseToken,
      wasSelfReview: next.wasSelfReview,
    },
    args.tracker,
  );
  await createRoundRow(transaction, {
    mrId,
    roundNumber: next.roundNumber,
    branchId: args.branchId,
    project,
    mrStatus: next.status,
  });
  const batch = buildNotificationBatch(decision.notifications, {
    projectId: args.projectId,
    mrId,
    actorId: args.actorId,
    now: args.now,
    opIdBase: opIdBaseOf(args.projectId, mrId, "create", args.opId),
  });
  await publishIfAny(transaction, args.publisher, batch);
  return { mrId, row };
}

async function resolveBranchId(
  transaction: Transaction,
  projectId: string,
  input: CreateMrInput,
): Promise<string | null> {
  const branchId = input.branchId;
  if (branchId === undefined || branchId === "") {
    return null;
  }
  const branch = await loadBranchInProject(transaction, projectId, branchId);
  return branch === null ? null : branchId;
}

async function evaluateCreateTransition(
  transaction: Transaction,
  projectId: string,
  actorId: string | null,
  project: NonNullable<Awaited<ReturnType<typeof lockProjectSnapshot>>>,
  now: Date,
): Promise<ReturnType<typeof evaluateTransition>> {
  const openMrs = await loadOpenMrSnapshots(transaction, projectId);
  return evaluateTransition(createTransitionFor(project), {
    project,
    mr: null,
    actor: actorOf(actorId),
    now: now.toISOString(),
    main: mainOf(project),
    openMrs,
    params: {},
  });
}

async function executeCreateMr(
  transaction: Transaction,
  context: {
    readonly projectId: string;
    readonly actorId: string | null;
    readonly input: CreateMrInput;
    readonly now: Date;
    readonly newId: (prefix: string) => string;
    readonly publisher: ReturnType<typeof resolvePublisher>;
  },
): Promise<MrCommandResult> {
  const { projectId, actorId, input, now, newId, publisher } = context;
  const tracker = createLockTracker();
  const project = await lockProjectSnapshot(transaction, projectId, tracker);
  if (project === null) {
    return fail(ErrorCodes.NotFound);
  }
  const decision = await evaluateCreateTransition(transaction, projectId, actorId, project, now);
  if (!decision.allowed || decision.next === null) {
    return fail(decision.code ?? ErrorCodes.InvalidTransition);
  }
  const branchId = await resolveBranchId(transaction, projectId, input);
  if (branchId === null) {
    return fail(ErrorCodes.NotFound);
  }
  if (actorId === null) {
    return fail(ErrorCodes.Forbidden);
  }
  const created = await persistCreatedMr({
    transaction,
    tracker,
    project,
    decision,
    actorId,
    branchId,
    now,
    newId,
    publisher,
    opId: input.opId,
    projectId,
  });
  return createMrSuccess(projectId, created);
}

function createMrSuccess(
  projectId: string,
  created: Awaited<ReturnType<typeof persistCreatedMr>>,
): MrCommandResult {
  return success({
    projectId,
    mrId: created.mrId,
    status: created.row.status,
    roundNumber: created.row.roundNumber,
    assigneeId: created.row.assigneeId,
    approvedBaseToken: created.row.approvedBaseToken,
    wasSelfReview: created.row.wasSelfReview,
    closeReason: created.row.closeReason,
    collaboratorIds: [],
  });
}

// 创建入口对外仍是 (actorId, projectId, mrId, input)；新 MR 尚未存在，mrId 传 null 并忽略。
export async function createMr(
  actorId: string | null,
  projectId: string,
  _mrId: string | null,
  input: CreateMrInput = {},
  deps: MrCommandDeps = {},
): Promise<MrCommandResult> {
  const db = resolveDb(deps);
  return withTransaction(db, (transaction) =>
    executeCreateMr(transaction, {
      projectId,
      actorId,
      input,
      now: resolveNow(deps),
      newId: resolveNewId(deps),
      publisher: resolvePublisher(deps),
    }),
  );
}
