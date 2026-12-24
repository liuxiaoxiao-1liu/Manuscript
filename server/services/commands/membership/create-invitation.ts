/**
 * 创建邀请（02 §7）。
 *
 * - 仅主编；授 OWNER 返回 400 invite_role_invalid；
 * - token 由 CSPRNG 生成（≥128 bit），只存哈希，明文仅在本次成功响应中出现一次；
 * - expires_in_hours 有上限，缺省时钟可注入以保证测试确定性。
 */
import { randomUUID } from "node:crypto";

import { actorOf, buildNotificationPlans, decideWriteAccess, Event } from "@server/domain";
import type { ProjectSnapshot } from "@server/domain";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { MAX_INVITE_EXPIRES_IN_HOURS, MAX_NORMALIZED_VALUE_LENGTH } from "@server/api/limits";
import { normalizeEmail } from "@server/auth/email";
import { generateTokenWithDigest } from "@server/auth/tokens";
import type { OutboxOp, ProjectPointer, Transaction } from "@server/repositories";
import { createLockTracker, lockProject, publishNotificationBatch } from "@server/repositories";
import {
  createInvitation as insertInvitation,
  findInvitationById,
  INVITE_ROLES,
  type InviteRole,
} from "@server/repositories/invitations";
import { findUserByEmail } from "@server/repositories/users";

import { findReplayMarker, loadSnapshot } from "./context";
import {
  buildCommandOutbox,
  materializeResourcePlans,
  type CommandOutboxInput,
} from "./notifications";
import {
  resolveCommandDatabase,
  resolveCommandNow,
  type CommandDeps,
  type CreateInvitationResult,
} from "./types";

export interface CreateInvitationInput {
  readonly projectId: string;
  readonly role: string;
  readonly identityType: string;
  readonly normalizedValue: string;
  readonly expiresInHours: number;
  readonly opId: string;
}

const IDENTITY_EMAIL = "email";

function validateCreateInput(input: CreateInvitationInput): InviteRole {
  if (!INVITE_ROLES.includes(input.role as InviteRole)) {
    throw new HttpBoundaryError(ERROR_CODES.invite_role_invalid);
  }
  // 02 §7：身份类型取值域仅 email，创建入口收紧为非 email 一律 400 invalid_request。
  if (input.identityType !== IDENTITY_EMAIL) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request);
  }
  if (
    input.normalizedValue.length === 0 ||
    input.normalizedValue.length > MAX_NORMALIZED_VALUE_LENGTH
  ) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request);
  }
  if (
    !Number.isInteger(input.expiresInHours) ||
    input.expiresInHours < 1 ||
    input.expiresInHours > MAX_INVITE_EXPIRES_IN_HOURS
  ) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request);
  }
  return input.role as InviteRole;
}

function bindNormalizedValue(identityType: string, value: string): string {
  // 02 §7：绑定值用于兑换时比较当前登录身份；邮箱口径与 02 §14.1 的规范化一致。
  return identityType === IDENTITY_EMAIL ? normalizeEmail(value) : value;
}

async function authorizeCreate(
  transaction: Transaction,
  pointer: ProjectPointer,
  actorId: string,
): Promise<ProjectSnapshot> {
  const snapshot = await loadSnapshot(transaction, pointer);
  const access = decideWriteAccess({
    project: snapshot,
    actor: actorOf(actorId),
    action: "manage_members",
  });
  if (!access.allowed) {
    throw new HttpBoundaryError(access.code);
  }
  return snapshot;
}

async function replayInvitation(
  transaction: Transaction,
  payload: Record<string, unknown>,
  projectId: string,
): Promise<CreateInvitationResult> {
  const invitationId = payload.resource_id;
  if (typeof invitationId !== "string") {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request);
  }
  const row = await findInvitationById(transaction, invitationId);
  if (row === null) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request);
  }
  return {
    replayed: true,
    invitationId,
    token: null,
    projectId,
    role: row.role,
    identityType: row.inviteeIdentityType,
    normalizedValue: row.normalizedValue,
    expiresAt: row.expiresAt.toISOString(),
    notificationsInserted: 0,
    outboxInserted: 0,
  };
}

interface CreatedInvitation {
  readonly invitationId: string;
  readonly token: string;
}

async function writeInvitation(
  transaction: Transaction,
  input: CreateInvitationInput,
  role: InviteRole,
  normalizedValue: string,
  expiresAt: Date,
): Promise<CreatedInvitation> {
  const tokenDigest = generateTokenWithDigest();
  const invitationId = randomUUID();
  const created = await insertInvitation(transaction, {
    id: invitationId,
    projectId: input.projectId,
    tokenHash: tokenDigest.digest,
    inviteeIdentityType: input.identityType,
    normalizedValue,
    role,
    expiresAt,
  });
  if (created === null) {
    throw new Error("邀请令牌摘要冲突，无法创建邀请");
  }
  return { invitationId, token: tokenDigest.token };
}

async function publishInvitation(
  transaction: Transaction,
  input: CreateInvitationInput,
  actorId: string,
  snapshot: ProjectSnapshot,
  created: CreatedInvitation,
  normalizedValue: string,
  now: Date,
): Promise<{ readonly notifications: number; readonly outbox: number }> {
  const invitee =
    input.identityType === IDENTITY_EMAIL
      ? await findUserByEmail(transaction, normalizedValue)
      : null;
  const inserts =
    invitee === null
      ? []
      : materializeResourcePlans(
          buildNotificationPlans(Event.InvitationSent, {
            project: snapshot,
            mr: null,
            actor: actorOf(actorId),
            inviteeId: invitee.id,
          }),
          {
            projectId: input.projectId,
            resourceType: "invitation",
            resourceId: created.invitationId,
            occurredAt: now,
          },
        );
  const outboxInput: CommandOutboxInput = {
    opId: input.opId,
    projectId: input.projectId,
    actorUserId: actorId,
    resourceType: "invitation",
    resourceId: created.invitationId,
    eventType: Event.InvitationSent,
  };
  const outboxOps: OutboxOp[] = [buildCommandOutbox(outboxInput)];
  const published = await publishNotificationBatch(transaction, {
    notifications: inserts,
    outbox: outboxOps,
  });
  return { notifications: published.notifications, outbox: published.outboxInserted };
}

async function executeCreateInvitation(
  transaction: Transaction,
  context: {
    readonly actorId: string;
    readonly input: CreateInvitationInput;
    readonly role: ReturnType<typeof validateCreateInput>;
    readonly normalizedValue: string;
    readonly now: Date;
    readonly expiresAt: Date;
  },
): Promise<CreateInvitationResult> {
  const { actorId, input, role, normalizedValue, now, expiresAt } = context;
  const tracker = createLockTracker();
  const pointer = await lockProject(transaction, input.projectId, tracker);
  if (pointer === null) {
    throw new HttpBoundaryError(ERROR_CODES.not_found);
  }
  // 02 §7：幂等重放不豁免权限，必须先按当前权限校验，被撤权者重放返 403。
  const snapshot = await authorizeCreate(transaction, pointer, actorId);
  const marker = await findReplayMarker(transaction, {
    opId: input.opId,
    actorId,
    projectId: input.projectId,
  });
  if (marker !== null) {
    return replayInvitation(transaction, marker.payload, input.projectId);
  }
  const created = await writeInvitation(transaction, input, role, normalizedValue, expiresAt);
  const published = await publishInvitation(
    transaction,
    input,
    actorId,
    snapshot,
    created,
    normalizedValue,
    now,
  );
  return {
    replayed: false,
    invitationId: created.invitationId,
    token: created.token,
    projectId: input.projectId,
    role,
    identityType: input.identityType,
    normalizedValue,
    expiresAt: expiresAt.toISOString(),
    notificationsInserted: published.notifications,
    outboxInserted: published.outbox,
  };
}

export async function createInvitation(
  actorId: string | null,
  input: CreateInvitationInput,
  deps: CommandDeps = {},
): Promise<CreateInvitationResult> {
  if (actorId === null) {
    throw new HttpBoundaryError(ERROR_CODES.not_found);
  }
  const role = validateCreateInput(input);
  const normalizedValue = bindNormalizedValue(input.identityType, input.normalizedValue);
  const now = resolveCommandNow(deps);
  const expiresAt = new Date(now.getTime() + input.expiresInHours * 60 * 60 * 1000);
  const db = resolveCommandDatabase(deps);
  return db.transaction((transaction) =>
    executeCreateInvitation(transaction, {
      actorId,
      input,
      role,
      normalizedValue,
      now,
      expiresAt,
    }),
  );
}
