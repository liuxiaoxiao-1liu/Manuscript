/**
 * T20 所有权交接（02 §3 T20、02 §6）。
 *
 * 守卫与收件人计划由领域层 evaluateTransition("T20") 产出；持久化保证 OWNER 角色在同一事务内
 * 由旧主编撤销并授予新主编、清理新主编在本项目的 MR 协作者身份，并落通知与 outbox。
 */
import { randomUUID } from "node:crypto";

import { actorOf, decideWriteAccess, evaluateTransition, Event } from "@server/domain";
import type { ProjectSnapshot, TransitionDecision } from "@server/domain";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import type { LockTracker, OutboxOp, ProjectPointer, Transaction } from "@server/repositories";
import {
  addMemberRole,
  clearMemberRemovalMark,
  createLockTracker,
  findUserById,
  incrementPermissionVersion,
  insertMemberRemovalEvent,
  lockProject,
  OWNER_ROLE,
  publishNotificationBatch,
} from "@server/repositories";

import { findReplayMarker, loadOpenMrSnapshots, loadSnapshot, mainSummaryOf } from "./context";
import { buildCommandOutbox, materializeResourcePlans } from "./notifications";
import { planTransferUnassignments } from "./sequence";
import type { PlannedTransition } from "./sequence";
import { persistPlannedTransitions } from "./sequence-persist";
import { removeProjectCollaborationsForUser, revokeActiveOwnerRole } from "./store";
import {
  resolveCommandDatabase,
  resolveCommandNow,
  type CommandDeps,
  type TransferOwnershipResult,
} from "./types";

export interface TransferOwnershipInput {
  readonly projectId: string;
  readonly targetUserId: string;
  readonly opId: string;
}

function replayTransfer(
  payload: Record<string, unknown>,
  projectId: string,
  actorId: string,
  targetUserId: string,
  permissionVersion: number,
): TransferOwnershipResult {
  const previous = payload.actor_user_id;
  const next = payload.target_user_id;
  return {
    replayed: true,
    projectId,
    previousOwnerId: typeof previous === "string" ? previous : actorId,
    nextOwnerId: typeof next === "string" ? next : targetUserId,
    removedCollaboratorRows: 0,
    permissionVersion,
    notificationsInserted: 0,
    outboxInserted: 0,
  };
}

function authorizeTransfer(
  project: ProjectSnapshot,
  pointer: ProjectPointer,
  actorId: string,
  input: TransferOwnershipInput,
  now: Date,
): TransitionDecision {
  const access = decideWriteAccess({
    project,
    actor: actorOf(actorId),
    action: "transfer_ownership",
  });
  if (!access.allowed) {
    throw new HttpBoundaryError(access.code);
  }
  const decision = evaluateTransition("T20", {
    project,
    mr: null,
    actor: actorOf(actorId),
    now: now.toISOString(),
    main: mainSummaryOf(pointer),
    params: { transferTargetId: input.targetUserId },
  });
  if (!decision.allowed) {
    throw new HttpBoundaryError(decision.code ?? ERROR_CODES.invalid_transition);
  }
  return decision;
}

async function grantOwnerRole(
  transaction: Transaction,
  projectId: string,
  targetUserId: string,
  tracker: LockTracker,
): Promise<void> {
  const revived = await clearMemberRemovalMark(transaction, {
    projectId,
    userId: targetUserId,
    role: OWNER_ROLE,
  });
  if (revived > 0) {
    return;
  }
  const inserted = await addMemberRole(
    transaction,
    { projectId, userId: targetUserId, role: OWNER_ROLE },
    tracker,
  );
  if (inserted === null) {
    throw new Error(`OWNER 角色授予失败：${projectId}/${targetUserId}`);
  }
}

async function applyOwnershipChange(
  transaction: Transaction,
  input: TransferOwnershipInput,
  actorId: string,
  now: Date,
  tracker: LockTracker,
): Promise<{ readonly removedCollaboratorRows: number; readonly permissionVersion: number }> {
  const revoked = await revokeActiveOwnerRole(transaction, {
    projectId: input.projectId,
    userId: actorId,
    at: now,
  });
  if (revoked !== 1) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_transition);
  }
  // 02 §10：交接撤销旧主编 OWNER 同样写独立解除事件，避免其以后重新获得角色被清 removed_at 后历史通知复现。
  await insertMemberRemovalEvent(transaction, {
    id: randomUUID(),
    projectId: input.projectId,
    userId: actorId,
    removedAt: now,
    createdAt: now,
  });
  await grantOwnerRole(transaction, input.projectId, input.targetUserId, tracker);
  // 01 §7：交接同时影响新旧主编，两人在同一事务内各自递增。
  const permissionVersion = await incrementPermissionVersion(transaction, actorId);
  await incrementPermissionVersion(transaction, input.targetUserId);
  const removedCollaboratorRows = await removeProjectCollaborationsForUser(transaction, {
    projectId: input.projectId,
    userId: input.targetUserId,
  });
  return { removedCollaboratorRows, permissionVersion };
}

async function publishTransfer(
  transaction: Transaction,
  input: TransferOwnershipInput,
  actorId: string,
  decision: TransitionDecision,
  transitions: readonly PlannedTransition[],
  now: Date,
): Promise<{ readonly notifications: number; readonly outbox: number }> {
  const inserts = [
    ...materializeResourcePlans(decision.notifications, {
      projectId: input.projectId,
      resourceType: "project",
      resourceId: input.projectId,
      occurredAt: now,
    }),
    ...transitions.flatMap((planned) =>
      materializeResourcePlans(planned.decision.notifications, {
        projectId: input.projectId,
        resourceType: "merge_request",
        resourceId: planned.mrId,
        occurredAt: now,
      }),
    ),
  ];
  const outboxOps: OutboxOp[] = [
    buildCommandOutbox({
      opId: input.opId,
      projectId: input.projectId,
      actorUserId: actorId,
      resourceType: "project",
      resourceId: input.projectId,
      eventType: Event.OwnershipTransferred,
      targetUserId: input.targetUserId,
    }),
  ];
  const published = await publishNotificationBatch(transaction, {
    notifications: inserts,
    outbox: outboxOps,
  });
  return { notifications: published.notifications, outbox: published.outboxInserted };
}

async function replayTransferIfPresent(
  transaction: Transaction,
  actorId: string,
  input: TransferOwnershipInput,
): Promise<TransferOwnershipResult | null> {
  const marker = await findReplayMarker(transaction, {
    opId: input.opId,
    actorId,
    projectId: input.projectId,
  });
  if (marker === null) {
    return null;
  }
  const operator = await findUserById(transaction, actorId);
  if (operator === null) {
    throw new HttpBoundaryError(ERROR_CODES.not_found);
  }
  return replayTransfer(
    marker.payload,
    input.projectId,
    actorId,
    input.targetUserId,
    operator.permissionVersion,
  );
}

async function executeTransfer(
  transaction: Transaction,
  actorId: string,
  input: TransferOwnershipInput,
  now: Date,
): Promise<TransferOwnershipResult> {
  const tracker = createLockTracker();
  const pointer = await lockProject(transaction, input.projectId, tracker);
  if (pointer === null) {
    throw new HttpBoundaryError(ERROR_CODES.not_found);
  }
  const replayed = await replayTransferIfPresent(transaction, actorId, input);
  if (replayed !== null) {
    return replayed;
  }
  const before = await loadSnapshot(transaction, pointer);
  const decision = authorizeTransfer(before, pointer, actorId, input, now);
  const { removedCollaboratorRows, permissionVersion } = await applyOwnershipChange(
    transaction,
    input,
    actorId,
    now,
    tracker,
  );
  // T20 撤销旧主编 OWNER 后按 T18 收回其未结 MR 的审稿指派，避免不变量 1 悬空。
  const after = await loadSnapshot(transaction, pointer);
  const mrs = await loadOpenMrSnapshots(transaction, input.projectId);
  const transitions = planTransferUnassignments({
    project: after,
    actor: actorOf(actorId),
    now: now.toISOString(),
    main: mainSummaryOf(pointer),
    mrs,
  });
  await persistPlannedTransitions(transaction, { project: after, mrs }, transitions);
  const published = await publishTransfer(transaction, input, actorId, decision, transitions, now);
  return {
    replayed: false,
    projectId: input.projectId,
    previousOwnerId: actorId,
    nextOwnerId: input.targetUserId,
    removedCollaboratorRows,
    permissionVersion,
    notificationsInserted: published.notifications,
    outboxInserted: published.outbox,
  };
}

export async function transferOwnership(
  actorId: string | null,
  input: TransferOwnershipInput,
  deps: CommandDeps = {},
): Promise<TransferOwnershipResult> {
  if (actorId === null) {
    throw new HttpBoundaryError(ERROR_CODES.not_found);
  }
  const db = resolveCommandDatabase(deps);
  const now = resolveCommandNow(deps);
  return db.transaction((transaction) => executeTransfer(transaction, actorId, input, now));
}
