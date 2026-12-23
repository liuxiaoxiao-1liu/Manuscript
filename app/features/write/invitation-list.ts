// 邀请列表的展示映射纯函数：只做字段改名与格式化，不推断权限、不补造令牌（03-frontend §1、§5）。
// DTO 键集以 server/services/invitations.ts 为单一事实源，见 02-backend §11.1。

import type { ReceivedInvitation, SentInvitation } from "../../shared/api/types";
import { formatUtcDateTime } from "../../shared/format/date";
import { roleLabel } from "../contracts/values";

export interface ReceivedInvitationRowView {
  readonly invitationId: string;
  readonly projectName: string;
  readonly projectSlug: string;
  readonly projectHref: string;
  readonly roleText: string;
  readonly expiresAt: string;
  readonly createdAt: string;
}

/** 收到的邀请行：对外寻址项目只用 slug（01-common §7）；列表不包含也不展示邀请令牌。 */
export const toReceivedInvitationRowView = (
  item: ReceivedInvitation,
): ReceivedInvitationRowView => ({
  invitationId: item.invitation_id,
  projectName: item.project_name,
  projectSlug: item.project_slug,
  projectHref: `/projects/${encodeURIComponent(item.project_slug)}`,
  roleText: roleLabel(item.role),
  expiresAt: formatUtcDateTime(item.expires_at),
  createdAt: formatUtcDateTime(item.created_at),
});

export const toReceivedInvitationRowViews = (
  items: readonly ReceivedInvitation[],
): ReceivedInvitationRowView[] => items.map(toReceivedInvitationRowView);

export interface SentInvitationRowView {
  readonly invitationId: string;
  readonly roleText: string;
  readonly invitee: string;
  readonly expiresAt: string;
  readonly createdAt: string;
}

/** 发出的邀请行：normalized_value 为归一化后的被邀请人标识（02-backend §7）。 */
export const toSentInvitationRowView = (item: SentInvitation): SentInvitationRowView => ({
  invitationId: item.invitation_id,
  roleText: roleLabel(item.role),
  invitee: item.normalized_value,
  expiresAt: formatUtcDateTime(item.expires_at),
  createdAt: formatUtcDateTime(item.created_at),
});

export const toSentInvitationRowViews = (
  items: readonly SentInvitation[],
): SentInvitationRowView[] => items.map(toSentInvitationRowView);
