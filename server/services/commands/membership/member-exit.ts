/**
 * 成员移除 / 退出（02 §4、§8）。
 *
 * 单事务顺序：项目行锁 → 成员状态 → T17/T18 → 自审重算 → outbox。
 * 移除者分支置 abandoned_mark，历史评论保留；op_id 命中时整条命令幂等重放（02 §8）。
 */
import { randomUUID } from "node:crypto";

import { actorOf, decideWriteAccess, isActiveMember } from "@server/domain";
import type { ProjectSnapshot } from "@server/domain";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import type { LockTracker, ProjectPointer, Transaction } from "@server/repositories";
import {
  archiveProject,
  createLockTracker,
  findUserById,
  incrementPermissionVersion,
  insertMemberRemovalEvent,
  lockProject,
  markMemberRemoved,
} from "@server/repositories";

import { findReplayMarker, loadOpenMrSnapshots, loadSnapshot, mainSummaryOf } from "./context";
import { persistMembershipSequence } from "./sequence-persist";
import { listBranchesForOwner } from "./store";
import {
  resolveCommandDatabase,
  resolveCommandNow,
  type CommandDeps,
  type RemoveMemberResult,
} from "./types";

export interface RemoveMemberInput {
  readonly projectId: string;
  readonly targetUserId: string;
  readonly opId: string;
}

export interface LeaveProjectInput {
  readonly projectId: string;
  readonly opId: string;
}

interface ExitOptions {
  readonly kind: "member_removed" | "member_left";
  readonly enforceOwner: boolean;
}

function replayResult(
  payload: Record<string, unknown>,
  projectId: string,
  archived: boolean,
  targetUserId: string,
  permissionVersion: number,
): RemoveMemberResult {
  const removed = payload.user_id;
  return {
    replayed: true,
    projectId,
    archived,
    removedUserId: typeof removed === "string" ? removed : targetUserId,
    permissionVersion,
    transitions: [],
    notificationsInserted: 0,
    outboxInserted: 0,
  };
}

async function authorizeExit(
  transaction: Transaction,
  pointer: ProjectPointer,
  actorId: string,
  targetUserId: string,
  options: ExitOptions,
): Promise<ProjectSnapshot> {
  const before = await loadSnapshot(transaction, pointer);
  if (options.enforceOwner) {
    const access = decideWriteAccess({
      project: before,
      actor: actorOf(actorId),
      action: "manage_members",
    });
    if (!access.allowed) {
      throw new HttpBoundaryError(access.code);
    }
  } else if (before.archived) {
    throw new HttpBoundaryError(ERROR_CODES.project_archived);
  }
  if (!isActiveMember(before, actorId) || !isActiveMember(before, targetUserId)) {
    throw new HttpBoundaryError(ERROR_CODES.not_found);
  }
  return before;
}

async function archiveWhenEmpty(
  transaction: Transaction,
  projectId: string,
  memberCount: number,
  tracker: LockTracker,
): Promise<void> {
  if (memberCount > 0) {
    return;
  }
  const outcome = await archiveProject(transaction, projectId, tracker);
  if (!outcome.ok) {
    throw new HttpBoundaryError(outcome.code);
  }
}

interface ExitWriteInput {
  readonly transaction: Transaction;
  readonly pointer: ProjectPointer;
  readonly actorId: string;
  readonly targetUserId: string;
  readonly opId: string;
  readonly now: Date;
  readonly options: ExitOptions;
  readonly before: ProjectSnapshot;
  readonly tracker: LockTracker;
}

async function loadExitState(
  transaction: Transaction,
  pointer: ProjectPointer,
  targetUserId: string,
  tracker: LockTracker,
) {
  const after = await loadSnapshot(transaction, pointer);
  const archived = after.members.length === 0;
  await archiveWhenEmpty(transaction, pointer.id, after.members.length, tracker);
  const projectAfter = archived ? { ...after, archived: true } : after;
  const mrs = await loadOpenMrSnapshots(transaction, pointer.id);
  const branches = await listBranchesForOwner(transaction, {
    projectId: pointer.id,
    ownerId: targetUserId,
  });
  return { archived, projectAfter, mrs, branches };
}

async function removeMemberRows(input: ExitWriteInput): Promise<void> {
  const { transaction, pointer, targetUserId } = input;
  const affected = await markMemberRemoved(
    transaction,
    { projectId: pointer.id, userId: targetUserId, removedAt: input.now },
    input.tracker,
  );
  if (affected === 0) {
    throw new HttpBoundaryError(ERROR_CODES.not_found);
  }
  await insertMemberRemovalEvent(transaction, {
    id: randomUUID(),
    projectId: pointer.id,
    userId: targetUserId,
    removedAt: input.now,
    createdAt: input.now,
  });
}

async function writeExit(input: ExitWriteInput): Promise<RemoveMemberResult> {
  const { transaction, pointer, actorId, targetUserId, options, before } = input;
  await removeMemberRows(input);
  // 01 §7：被移出者 / 退出者在同一事务内递增；响应返回操作者本人最新值。
  await incrementPermissionVersion(transaction, targetUserId);
  const operator = await findUserById(transaction, actorId);
  if (operator === null) {
    throw new HttpBoundaryError(ERROR_CODES.not_found);
  }
  const { archived, projectAfter, mrs, branches } = await loadExitState(
    transaction,
    pointer,
    targetUserId,
    input.tracker,
  );
  const change = { kind: options.kind, userId: targetUserId } as const;
  const persisted = await persistMembershipSequence({
    transaction,
    projectId: pointer.id,
    actorUserId: actorId,
    now: input.now,
    opId: input.opId,
    change,
    planInput: {
      before,
      project: projectAfter,
      actor: actorOf(actorId),
      now: input.now.toISOString(),
      main: mainSummaryOf(pointer),
      change,
      mrs,
      branches,
    },
    invitationId: null,
    outboxResourceType: "project",
    outboxResourceId: pointer.id,
  });
  return {
    replayed: false,
    projectId: pointer.id,
    archived,
    removedUserId: targetUserId,
    permissionVersion: operator.permissionVersion,
    transitions: persisted.transitions,
    notificationsInserted: persisted.notificationsInserted,
    outboxInserted: persisted.outboxInserted,
  };
}

async function runExit(
  actorId: string | null,
  projectId: string,
  targetUserId: string,
  opId: string,
  deps: CommandDeps,
  options: ExitOptions,
): Promise<RemoveMemberResult> {
  if (actorId === null) {
    throw new HttpBoundaryError(ERROR_CODES.not_found);
  }
  const db = resolveCommandDatabase(deps);
  const now = resolveCommandNow(deps);
  return db.transaction(async (transaction) => {
    const tracker = createLockTracker();
    const pointer = await lockProject(transaction, projectId, tracker);
    if (pointer === null) {
      throw new HttpBoundaryError(ERROR_CODES.not_found);
    }
    const marker = await findReplayMarker(transaction, { opId, actorId, projectId });
    if (marker !== null) {
      const operator = await findUserById(transaction, actorId);
      if (operator === null) {
        throw new HttpBoundaryError(ERROR_CODES.not_found);
      }
      return replayResult(
        marker.payload,
        projectId,
        pointer.archivedAt !== null,
        targetUserId,
        operator.permissionVersion,
      );
    }
    const before = await authorizeExit(transaction, pointer, actorId, targetUserId, options);
    return writeExit({
      transaction,
      pointer,
      actorId,
      targetUserId,
      opId,
      now,
      options,
      before,
      tracker,
    });
  });
}

export async function removeMember(
  actorId: string | null,
  input: RemoveMemberInput,
  deps: CommandDeps = {},
): Promise<RemoveMemberResult> {
  return runExit(actorId, input.projectId, input.targetUserId, input.opId, deps, {
    kind: "member_removed",
    enforceOwner: true,
  });
}

export async function leaveProject(
  actorId: string | null,
  input: LeaveProjectInput,
  deps: CommandDeps = {},
): Promise<RemoveMemberResult> {
  if (actorId === null) {
    throw new HttpBoundaryError(ERROR_CODES.not_found);
  }
  return runExit(actorId, input.projectId, actorId, input.opId, deps, {
    kind: "member_left",
    enforceOwner: false,
  });
}
