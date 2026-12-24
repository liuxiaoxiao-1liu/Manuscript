"use client";

import {
  toSentInvitationRowViews,
  type SentInvitationRowView,
} from "../../../features/write/invitation-list";
import { ConfirmBar, ReadOnlyNotice, WriteErrorNotice } from "../../../features/write/write-ui";
import type { ApiError } from "../../../shared/api/client";
import type { MemberSummary, SentInvitation } from "../../../shared/api/types";
import { MembersInvitationPanel } from "./members-invitation-panel";
import { MembersCard } from "./members-list";
import { useMembersManager, type MembersManagerController } from "./use-members-manager";

export interface MembersManagerProps {
  readonly slug: string;
  readonly members: readonly MemberSummary[];
  readonly canManage: boolean;
  readonly readOnly: boolean;
  readonly sentInvitations: readonly SentInvitation[];
  readonly sentInvitationsTotal: number;
  readonly sentInvitationsError: ApiError | null;
  readonly sentInvitationsNextHref: string | null;
}

interface InvitationSectionProps {
  readonly manager: MembersManagerController;
  readonly sentRows: readonly SentInvitationRowView[];
  readonly sentInvitationsTotal: number;
  readonly sentInvitationsError: ApiError | null;
  readonly sentInvitationsNextHref: string | null;
}

function InvitationSection(props: InvitationSectionProps) {
  const { manager } = props;
  return (
    <MembersInvitationPanel
      role={manager.invite.role}
      inviteeEmail={manager.invite.inviteeEmail}
      expiresInHours={manager.invite.expiresInHours}
      inviteErrors={manager.invite.inviteErrors}
      inviteNotice={manager.invite.inviteNotice}
      displayedToken={manager.invite.displayedToken}
      createdInvitationId={manager.invite.createdInvitationId}
      invitePending={manager.invite.pending}
      busy={manager.busy}
      disabled={manager.disabled}
      inviteError={manager.invite.error}
      sentRows={props.sentRows}
      sentInvitationsTotal={props.sentInvitationsTotal}
      sentInvitationsError={props.sentInvitationsError}
      sentNotice={manager.sentNotice}
      sentInvitationsNextHref={props.sentInvitationsNextHref}
      onRoleChange={manager.invite.setRole}
      onEmailChange={manager.invite.setInviteeEmail}
      onExpiresChange={manager.invite.setExpiresInHours}
      onSubmit={manager.onInviteSubmit}
      onHideToken={manager.onHideToken}
      onRevokeClick={manager.onRevokeClick}
    />
  );
}

export function MembersManager(props: MembersManagerProps) {
  const manager = useMembersManager(props.slug, props.readOnly);
  const sentRows = toSentInvitationRowViews(props.sentInvitations);
  return (
    <div className="space-y-lg">
      {manager.disabled ? <ReadOnlyNotice>该项目已归档，仅可查看</ReadOnlyNotice> : null}

      <MembersCard
        members={props.members}
        canManage={props.canManage}
        busy={manager.busy}
        disabled={manager.disabled}
        memberNotice={manager.memberNotice}
        onRemoveClick={manager.onRemoveClick}
        onTransferClick={manager.onTransferClick}
      />

      {props.canManage ? (
        <InvitationSection
          manager={manager}
          sentRows={sentRows}
          sentInvitationsTotal={props.sentInvitationsTotal}
          sentInvitationsError={props.sentInvitationsError}
          sentInvitationsNextHref={props.sentInvitationsNextHref}
        />
      ) : null}

      <WriteErrorNotice error={manager.memberError} />

      {manager.confirmTarget === null ? null : (
        <ConfirmBar
          message={manager.confirmTarget.message}
          pending={manager.busy}
          onConfirm={manager.onConfirm}
          onCancel={manager.onCancelConfirm}
        />
      )}
    </div>
  );
}
