/**
 * 协作者增删命令（02 §11、01 §8、02 §6）。
 *
 * 仅发起人可操作；候选资格、上限 3 与终态拒绝由领域守卫判定；
 * 增删与通知/outbox 同事务，失效按 02 §6 谓词在读取时重算（02 §10）。
 */
import {
  actorOf,
  buildNotificationPlans,
  evaluateCollaboratorAdd,
  evaluateCollaboratorRemove,
  Event,
} from "@server/domain";
import type { Actor, MrSnapshot, ProjectSnapshot } from "@server/domain";
import { ErrorCodes } from "@server/domain";
import {
  addCollaborator as insertCollaboratorRow,
  createLockTracker,
  listCollaboratorIds,
  removeCollaborator as deleteCollaboratorRow,
} from "@server/repositories";
import type { Transaction } from "@server/repositories";

import { lockMrSnapshot, lockProjectSnapshot } from "./context";
import type { LockedMr } from "./context";
import { buildNotificationBatch, publishIfAny } from "./notify";
import {
  CommandAbort,
  fail,
  opIdBaseOf,
  resolveDb,
  resolveNow,
  resolvePublisher,
  success,
  withTransaction,
} from "./runtime";
import type {
  CollaboratorCommandInput,
  MrCommandDeps,
  MrCommandResult,
  NotificationPublisher,
} from "./types";

type CollaboratorMode = "add" | "remove";

interface CollaboratorPersistArgs {
  readonly transaction: Transaction;
  readonly mode: CollaboratorMode;
  readonly project: ProjectSnapshot;
  readonly locked: LockedMr;
  readonly actor: Actor;
  readonly targetUserId: string;
  readonly projectId: string;
  readonly mrId: string;
  readonly actorId: string | null;
  readonly now: Date;
  readonly publisher: NotificationPublisher;
  readonly opId: string | undefined;
}

async function mutateRelation(
  transaction: Transaction,
  mode: CollaboratorMode,
  mrId: string,
  userId: string,
): Promise<void> {
  if (mode === "add") {
    const inserted = await insertCollaboratorRow(transaction, { mrId, userId });
    if (!inserted) {
      throw new CommandAbort(ErrorCodes.CollaboratorInvalid);
    }
    return;
  }
  const removed = await deleteCollaboratorRow(transaction, { mrId, userId });
  if (removed !== 1) {
    throw new CommandAbort(ErrorCodes.CollaboratorInvalid);
  }
}

async function persistCollaboration(args: CollaboratorPersistArgs): Promise<void> {
  await mutateRelation(args.transaction, args.mode, args.mrId, args.targetUserId);
  const eventType = args.mode === "add" ? Event.CollaboratorAdded : Event.CollaboratorRemoved;
  const plans = buildNotificationPlans(eventType, {
    project: args.project,
    mr: args.locked.snapshot,
    actor: args.actor,
    collaboratorId: args.targetUserId,
  });
  const batch = buildNotificationBatch(plans, {
    projectId: args.projectId,
    mrId: args.mrId,
    actorId: args.actorId,
    now: args.now,
    opIdBase: opIdBaseOf(
      args.projectId,
      args.mrId,
      args.mode === "add" ? "collaborator-add" : "collaborator-remove",
      args.opId,
    ),
    targetUserId: args.targetUserId,
  });
  await publishIfAny(args.transaction, args.publisher, batch);
}

function collaboratorSuccess(
  projectId: string,
  mrId: string,
  mr: MrSnapshot,
  collaboratorIds: readonly string[],
): MrCommandResult {
  return success({
    projectId,
    mrId,
    status: mr.status,
    roundNumber: mr.roundNumber,
    assigneeId: mr.assigneeId,
    approvedBaseToken: mr.approvedBaseToken,
    wasSelfReview: mr.wasSelfReview,
    closeReason: mr.closeReason,
    collaboratorIds,
  });
}

async function executeCollaboratorCommand(
  transaction: Parameters<Parameters<typeof withTransaction>[1]>[0],
  mode: CollaboratorMode,
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: CollaboratorCommandInput,
  context: { readonly now: Date; readonly publisher: ReturnType<typeof resolvePublisher> },
): Promise<MrCommandResult> {
  const tracker = createLockTracker();
  const project = await lockProjectSnapshot(transaction, projectId, tracker);
  if (project === null) {
    return fail(ErrorCodes.NotFound);
  }
  const locked = await lockMrSnapshot(transaction, projectId, mrId, tracker);
  if (locked === null) {
    return fail(ErrorCodes.NotFound);
  }
  const actor = actorOf(actorId);
  const targetUserId = input.targetUserId;
  const mutation = { project, mr: locked.snapshot, actor, targetUserId };
  const decision =
    mode === "add" ? evaluateCollaboratorAdd(mutation) : evaluateCollaboratorRemove(mutation);
  if (!decision.allowed) {
    return fail(decision.code, locked.snapshot.status);
  }
  if (targetUserId === undefined || targetUserId === "") {
    return fail(ErrorCodes.CollaboratorInvalid);
  }
  await persistCollaboration({
    transaction,
    mode,
    project,
    locked,
    actor,
    targetUserId,
    projectId,
    mrId,
    actorId,
    now: context.now,
    publisher: context.publisher,
    opId: input.opId,
  });
  const collaboratorIds = await listCollaboratorIds(transaction, mrId);
  return collaboratorSuccess(projectId, mrId, locked.snapshot, collaboratorIds);
}

async function runCollaboratorCommand(
  mode: CollaboratorMode,
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: CollaboratorCommandInput,
  deps: MrCommandDeps,
): Promise<MrCommandResult> {
  const db = resolveDb(deps);
  const now = resolveNow(deps);
  const publisher = resolvePublisher(deps);
  return withTransaction(db, (transaction) =>
    executeCollaboratorCommand(transaction, mode, actorId, projectId, mrId, input, {
      now,
      publisher,
    }),
  );
}

export function addCollaborator(
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: CollaboratorCommandInput = {},
  deps: MrCommandDeps = {},
): Promise<MrCommandResult> {
  return runCollaboratorCommand("add", actorId, projectId, mrId, input, deps);
}

export function removeCollaborator(
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: CollaboratorCommandInput = {},
  deps: MrCommandDeps = {},
): Promise<MrCommandResult> {
  return runCollaboratorCommand("remove", actorId, projectId, mrId, input, deps);
}
