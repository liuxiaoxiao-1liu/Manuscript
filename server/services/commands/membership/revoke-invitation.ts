/**
 * 撤销邀请（02 §7、02 §11）。
 *
 * 仅主编可撤销；条件 UPDATE 与兑换互斥，后到者或已过期/已用一律 410 invite_invalid。
 */
import { actorOf, decideWriteAccess } from "@server/domain";
import type { ProjectSnapshot } from "@server/domain";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import type { Transaction } from "@server/repositories";
import { createLockTracker, lockProject, publishNotificationBatch } from "@server/repositories";
import {
  findInvitationById,
  revokeInvitation as revokeInvitationRow,
} from "@server/repositories/invitations";

import { findReplayMarker, loadSnapshot } from "./context";
import { buildCommandOutbox } from "./notifications";
import {
  resolveCommandDatabase,
  resolveCommandNow,
  type CommandDeps,
  type RevokeInvitationResult,
} from "./types";

export interface RevokeInvitationInput {
  readonly projectId: string;
  readonly invitationId: string;
  readonly opId: string;
}

function authorizeRevoke(actorId: string, snapshot: ProjectSnapshot): void {
  const access = decideWriteAccess({
    project: snapshot,
    actor: actorOf(actorId),
    action: "revoke_invitation",
  });
  if (!access.allowed) {
    throw new HttpBoundaryError(access.code);
  }
}

async function revokeAndRecord(
  transaction: Transaction,
  actorId: string,
  input: RevokeInvitationInput,
  now: Date,
): Promise<void> {
  const invitation = await findInvitationById(transaction, input.invitationId);
  if (invitation === null || invitation.projectId !== input.projectId) {
    throw new HttpBoundaryError(ERROR_CODES.not_found);
  }
  const affected = await revokeInvitationRow(transaction, {
    invitationId: input.invitationId,
    projectId: input.projectId,
    at: now,
  });
  if (affected !== 1) {
    throw new HttpBoundaryError(ERROR_CODES.invite_invalid);
  }
  await publishNotificationBatch(transaction, {
    notifications: [],
    outbox: [
      buildCommandOutbox({
        opId: input.opId,
        projectId: input.projectId,
        actorUserId: actorId,
        resourceType: "invitation",
        resourceId: input.invitationId,
      }),
    ],
  });
}

export async function revokeInvitation(
  actorId: string | null,
  input: RevokeInvitationInput,
  deps: CommandDeps = {},
): Promise<RevokeInvitationResult> {
  if (actorId === null) {
    throw new HttpBoundaryError(ERROR_CODES.not_found);
  }
  const db = resolveCommandDatabase(deps);
  const now = resolveCommandNow(deps);
  return db.transaction(async (transaction) => {
    const tracker = createLockTracker();
    const pointer = await lockProject(transaction, input.projectId, tracker);
    if (pointer === null) {
      throw new HttpBoundaryError(ERROR_CODES.not_found);
    }
    const marker = await findReplayMarker(transaction, {
      opId: input.opId,
      actorId,
      projectId: input.projectId,
    });
    if (marker !== null) {
      return { replayed: true, invitationId: input.invitationId, revoked: false };
    }
    const snapshot = await loadSnapshot(transaction, pointer);
    authorizeRevoke(actorId, snapshot);
    await revokeAndRecord(transaction, actorId, input, now);
    return { replayed: false, invitationId: input.invitationId, revoked: true };
  });
}
