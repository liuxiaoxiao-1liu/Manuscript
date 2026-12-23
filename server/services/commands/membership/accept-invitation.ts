/**
 * 兑换邀请（02 §7、02 §11、02 §4）。
 *
 * 失败口径统一 410 invite_invalid（过期 / 撤销 / 已用 / 身份不符 / 邮箱未验证），
 * 只有未登录返 401 unauthenticated；成员关系变化后按 02 §4 顺序触发 T16a/T19/T21。
 */
import { actorOf, findMember, isActiveMember } from "@server/domain";
import type { MembershipChange, ProjectSnapshot } from "@server/domain";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { normalizeEmail } from "@server/auth/email";
import { sha256Hex } from "@server/auth/tokens";
import type { LockTracker, ProjectPointer, Transaction } from "@server/repositories";
import {
  addMemberRole,
  clearMemberRemovalMark,
  createLockTracker,
  lockProject,
} from "@server/repositories";
import {
  findInvitationByTokenHash,
  INVITE_ROLES,
  redeemInvitation as consumeInvitation,
  type InvitationRow,
  type InviteRole,
} from "@server/repositories/invitations";
import { findUserById, incrementPermissionVersion } from "@server/repositories/users";
import type { UserRow } from "@server/repositories/users";

import { loadOpenMrSnapshots, loadSnapshot, mainSummaryOf } from "./context";
import { persistMembershipSequence } from "./sequence-persist";
import { setBranchesAbandonedForOwner } from "./store";
import {
  resolveCommandDatabase,
  resolveCommandNow,
  type AcceptInvitationResult,
  type CommandDeps,
} from "./types";

export interface AcceptInvitationInput {
  readonly token: string;
  readonly opId: string;
}

const IDENTITY_EMAIL = "email";

interface RedemptionContext {
  readonly invitation: InvitationRow;
  readonly pointer: ProjectPointer;
  readonly role: InviteRole;
}

function inviteInvalid(): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.invite_invalid);
}

function validateIdentity(invitation: InvitationRow, user: UserRow): void {
  if (invitation.inviteeIdentityType !== IDENTITY_EMAIL) {
    throw inviteInvalid();
  }
  if (normalizeEmail(invitation.normalizedValue) !== user.emailNormalized) {
    throw inviteInvalid();
  }
  if (user.emailVerifiedAt === null) {
    throw inviteInvalid();
  }
}

function validateInvitationState(
  invitation: InvitationRow,
  pointer: ProjectPointer,
  now: Date,
): InviteRole {
  if (pointer.archivedAt !== null) {
    throw new HttpBoundaryError(ERROR_CODES.project_archived);
  }
  if (
    invitation.usedAt !== null ||
    invitation.revokedAt !== null ||
    invitation.expiresAt.getTime() <= now.getTime()
  ) {
    throw inviteInvalid();
  }
  if (!INVITE_ROLES.includes(invitation.role)) {
    throw new HttpBoundaryError(ERROR_CODES.invite_role_invalid);
  }
  return invitation.role;
}

async function resolveRedemption(
  transaction: Transaction,
  actorId: string,
  tokenHash: string,
  now: Date,
  tracker: LockTracker,
): Promise<RedemptionContext> {
  const invitation = await findInvitationByTokenHash(transaction, tokenHash);
  if (invitation === null) {
    throw inviteInvalid();
  }
  const pointer = await lockProject(transaction, invitation.projectId, tracker);
  if (pointer === null) {
    throw inviteInvalid();
  }
  const user = await findUserById(transaction, actorId);
  if (user === null) {
    throw new HttpBoundaryError(ERROR_CODES.unauthenticated);
  }
  validateIdentity(invitation, user);
  const role = validateInvitationState(invitation, pointer, now);
  return { invitation, pointer, role };
}

async function grantInvitedRole(
  transaction: Transaction,
  input: {
    readonly projectId: string;
    readonly userId: string;
    readonly role: InviteRole;
    readonly hadRole: boolean;
    readonly tracker: LockTracker;
  },
): Promise<boolean> {
  if (input.hadRole) {
    return false;
  }
  const revived = await clearMemberRemovalMark(transaction, {
    projectId: input.projectId,
    userId: input.userId,
    role: input.role,
  });
  if (revived > 0) {
    return true;
  }
  const inserted = await addMemberRole(
    transaction,
    { projectId: input.projectId, userId: input.userId, role: input.role },
    input.tracker,
  );
  if (inserted === null) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_transition);
  }
  return true;
}

interface AppliedRedemption {
  readonly before: ProjectSnapshot;
  readonly after: ProjectSnapshot;
  readonly roleAdded: boolean;
  readonly wasAlreadyMember: boolean;
  readonly permissionVersion: number;
}

async function readPermissionVersion(transaction: Transaction, actorId: string): Promise<number> {
  const user = await findUserById(transaction, actorId);
  if (user === null) {
    throw new HttpBoundaryError(ERROR_CODES.unauthenticated);
  }
  return user.permissionVersion;
}

async function applyRedemption(
  transaction: Transaction,
  context: RedemptionContext,
  actorId: string,
  now: Date,
  tracker: LockTracker,
): Promise<AppliedRedemption> {
  const before = await loadSnapshot(transaction, context.pointer);
  const wasAlreadyMember = isActiveMember(before, actorId);
  const hadRole = findMember(before, actorId)?.roles.includes(context.role) ?? false;
  const consumed = await consumeInvitation(transaction, {
    invitationId: context.invitation.id,
    at: now,
  });
  if (consumed !== 1) {
    throw inviteInvalid();
  }
  const roleAdded = await grantInvitedRole(transaction, {
    projectId: context.invitation.projectId,
    userId: actorId,
    role: context.role,
    hadRole,
    tracker,
  });
  if (!wasAlreadyMember) {
    await setBranchesAbandonedForOwner(transaction, {
      projectId: context.invitation.projectId,
      ownerId: actorId,
      abandoned: false,
    });
  }
  const after = await loadSnapshot(transaction, context.pointer);
  // 01 §7：仅当角色并集实际变化时递增；已是该角色成员时只返回当前值。
  const permissionVersion = roleAdded
    ? await incrementPermissionVersion(transaction, actorId)
    : await readPermissionVersion(transaction, actorId);
  return { before, after, roleAdded, wasAlreadyMember, permissionVersion };
}

async function persistAcceptance(
  transaction: Transaction,
  context: RedemptionContext,
  actorId: string,
  input: AcceptInvitationInput,
  now: Date,
  applied: AppliedRedemption,
): Promise<AcceptInvitationResult> {
  const mrs = await loadOpenMrSnapshots(transaction, context.invitation.projectId);
  const change: MembershipChange = { kind: "invitation_accepted", userId: actorId };
  const persisted = await persistMembershipSequence({
    transaction,
    projectId: context.invitation.projectId,
    actorUserId: actorId,
    now,
    opId: input.opId,
    change,
    planInput: {
      before: applied.before,
      project: applied.after,
      actor: actorOf(actorId),
      now: now.toISOString(),
      main: mainSummaryOf(context.pointer),
      change,
      mrs,
    },
    invitationId: context.invitation.id,
    outboxResourceType: "invitation",
    outboxResourceId: context.invitation.id,
  });
  return {
    invitationId: context.invitation.id,
    projectId: context.invitation.projectId,
    userId: actorId,
    role: context.role,
    wasAlreadyMember: applied.wasAlreadyMember,
    roleAdded: applied.roleAdded,
    permissionVersion: applied.permissionVersion,
    transitions: persisted.transitions,
    notificationsInserted: persisted.notificationsInserted,
    outboxInserted: persisted.outboxInserted,
  };
}

export async function acceptInvitation(
  actorId: string | null,
  input: AcceptInvitationInput,
  deps: CommandDeps = {},
): Promise<AcceptInvitationResult> {
  if (actorId === null) {
    throw new HttpBoundaryError(ERROR_CODES.unauthenticated);
  }
  const db = resolveCommandDatabase(deps);
  const now = resolveCommandNow(deps);
  const tokenHash = sha256Hex(input.token);
  return db.transaction(async (transaction) => {
    const tracker = createLockTracker();
    const context = await resolveRedemption(transaction, actorId, tokenHash, now, tracker);
    const applied = await applyRedemption(transaction, context, actorId, now, tracker);
    return persistAcceptance(transaction, context, actorId, input, now, applied);
  });
}
