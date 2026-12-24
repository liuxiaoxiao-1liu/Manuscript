/**
 * 待处理邀请列表读服务（01 §5 第 17 行「待处理邀请（发出的）」、01 §5.1 跨项目视图
 * 「待处理邀请（收到的）」、02 §7、§10）。
 *
 * - 收到的：以登录用户为界，匹配 `invitee_identity_type = 'email'` 且
 *   `normalized_value = 当前用户 email_normalized` 的待处理邀请，未登录 401 `unauthenticated`；
 * - 发出的：项目内读入口，仅主编可见（其他身份与未登录同形 404，01 §8）；
 * - 两项都只返回「未使用、未撤销、未过期」的 pending 集合，按 `expires_at` 升序；
 * - 响应不含邀请令牌（明文与哈希都不输出）。
 */
import type { InviteRole } from "@contracts/enums";
import { actorOf, decideResourceAccess, receivedInvitationScope } from "@server/domain";
import {
  ERROR_CODES,
  HttpBoundaryError,
  createCursorCodec,
  createListEnvelope,
  notVisible,
  type CursorPayload,
  type ListEnvelope,
} from "@server/http";
import {
  countPendingReceivedInvitations,
  countPendingSentInvitations,
  listPendingReceivedInvitationPage,
  listPendingSentInvitationPage,
  type ReceivedInvitationPageRow,
  type SentInvitationPageRow,
} from "@server/repositories/invitations";
import { findUserById } from "@server/repositories/users";

import { resolveExecutor, resolveNow, resolveSecret, type ReadServiceDeps } from "./deps";
import { requireStringSortKey, resolvePageQuery, type PageQuery } from "./list-query";
import { loadProjectById } from "./read-store";

/** 跨项目视图：scope 不绑定项目，userId 仍绑定身份（02 §10）。 */
const RECEIVED_INVITATION_SCOPE = "received_invitations";

export interface ReceivedInvitationItem {
  readonly invitation_id: string;
  readonly project_id: string;
  /** 01 §7：对外寻址项目只用 slug。 */
  readonly project_slug: string;
  readonly project_name: string;
  readonly role: InviteRole;
  readonly expires_at: string;
  readonly created_at: string;
}

export type ReceivedInvitationListResult = ListEnvelope<ReceivedInvitationItem>;

export interface SentInvitationItem {
  readonly invitation_id: string;
  readonly role: InviteRole;
  readonly normalized_value: string;
  readonly expires_at: string;
  readonly created_at: string;
}

export type SentInvitationListResult = ListEnvelope<SentInvitationItem>;

function unauthenticated(): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.unauthenticated, {
    cause: { reason: "cross-project-view" },
  });
}

function toCursor(payload: CursorPayload): CursorPayload {
  return { sortKey: requireStringSortKey(payload), id: payload.id };
}

function toReceivedItem(row: ReceivedInvitationPageRow): ReceivedInvitationItem {
  return {
    invitation_id: row.invitationId,
    project_id: row.projectId,
    project_slug: row.projectSlug,
    project_name: row.projectName,
    role: row.role,
    expires_at: row.expiresAt.toISOString(),
    created_at: row.createdAt.toISOString(),
  };
}

function toSentItem(row: SentInvitationPageRow): SentInvitationItem {
  return {
    invitation_id: row.invitationId,
    role: row.role,
    normalized_value: row.normalizedValue,
    expires_at: row.expiresAt.toISOString(),
    created_at: row.createdAt.toISOString(),
  };
}

function nextCursorFor(
  secret: string,
  rows: readonly { readonly invitationId: string; readonly sortKey: string }[],
  hasMore: boolean,
): string | null {
  const last = rows.at(-1);
  return hasMore && last !== undefined
    ? createCursorCodec(secret).encode({ sortKey: last.sortKey, id: last.invitationId })
    : null;
}

/** 收到的待处理邀请（跨项目视图）：未登录 401；只含本人邮箱且 pending 的邀请。 */
export async function listReceivedInvitations(
  userId: string | null,
  query: PageQuery = {},
  deps: ReadServiceDeps = {},
): Promise<ReceivedInvitationListResult> {
  if (userId === null) {
    throw unauthenticated();
  }
  if (receivedInvitationScope(actorOf(userId)).kind === "none") {
    throw unauthenticated();
  }
  const executor = resolveExecutor(deps);
  const user = await findUserById(executor, userId);
  if (user === null) {
    throw unauthenticated();
  }

  const now = resolveNow(deps);
  const secret = resolveSecret(deps);
  const page = resolvePageQuery(query, {
    scope: RECEIVED_INVITATION_SCOPE,
    userId,
    secret,
    now,
  });
  const cursor = page.cursor === null ? null : toCursor(page.cursor);

  const [result, total] = await Promise.all([
    listPendingReceivedInvitationPage(executor, {
      emailNormalized: user.emailNormalized,
      now,
      cursor,
      limit: page.pageSize,
    }),
    countPendingReceivedInvitations(executor, { emailNormalized: user.emailNormalized, now }),
  ]);

  return createListEnvelope({
    items: result.rows.map(toReceivedItem),
    total,
    nextCursor: nextCursorFor(secret, result.rows, result.hasMore),
    snapshotToken: page.snapshotToken,
  });
}

async function authorizeSentInvitations(
  executor: ReturnType<typeof resolveExecutor>,
  actorId: string | null,
  projectId: string,
) {
  if (actorId === null) {
    throw notVisible();
  }
  const project = await loadProjectById(executor, projectId);
  if (project === null) {
    throw notVisible();
  }
  const access = decideResourceAccess({
    project: project.snapshot,
    actor: actorOf(actorId),
    resource: "pending_invitation_sent",
  });
  if (!access.visible) {
    throw new HttpBoundaryError(access.code);
  }
  return actorId;
}

/** 发出的待处理邀请（项目内）：仅主编可见，未登录与其他身份同形 404；归档项目 410。 */
export async function listSentInvitations(
  actorId: string | null,
  projectId: string,
  query: PageQuery = {},
  deps: ReadServiceDeps = {},
): Promise<SentInvitationListResult> {
  const executor = resolveExecutor(deps);
  const authorizedActorId = await authorizeSentInvitations(executor, actorId, projectId);
  const now = resolveNow(deps);
  const secret = resolveSecret(deps);
  const page = resolvePageQuery(query, {
    scope: `sent_invitations:${projectId}`,
    userId: authorizedActorId,
    secret,
    now,
  });
  const cursor = page.cursor === null ? null : toCursor(page.cursor);
  const [result, total] = await Promise.all([
    listPendingSentInvitationPage(executor, {
      projectId,
      now,
      cursor,
      limit: page.pageSize,
    }),
    countPendingSentInvitations(executor, { projectId, now }),
  ]);
  return createListEnvelope({
    items: result.rows.map(toSentItem),
    total,
    nextCursor: nextCursorFor(secret, result.rows, result.hasMore),
    snapshotToken: page.snapshotToken,
  });
}
