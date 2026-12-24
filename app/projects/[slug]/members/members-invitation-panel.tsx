import Link from "next/link";
import type { FormEvent } from "react";

import { INVITE_ROLE, type InviteRole } from "@contracts/enums";

import { TextField } from "../../../features/auth/fields";
import { roleLabel } from "../../../features/contracts/values";
import { Chip, EmptyBlock } from "../../../features/ui/blocks";
import type { WriteErrorDecision } from "../../../features/write/error-routing";
import type { SentInvitationRowView } from "../../../features/write/invitation-list";
import {
  MAX_INVITATION_EXPIRES_HOURS,
  parseInviteRole,
  type InvitationFieldErrors,
} from "../../../features/write/validation";
import {
  FormActions,
  StatusMessage,
  WriteErrorNotice,
  FieldLabel,
} from "../../../features/write/write-ui";
import type { ApiError } from "../../../shared/api/client";
import { Button } from "../../../shared/ui/button";
import { Card } from "../../../shared/ui/card";
import { ErrorNotice } from "../../../shared/ui/error-notice";

export interface MembersInvitationPanelProps {
  readonly role: InviteRole;
  readonly inviteeEmail: string;
  readonly expiresInHours: string;
  readonly inviteErrors: InvitationFieldErrors;
  readonly inviteNotice: string | null;
  readonly displayedToken: string | null;
  readonly createdInvitationId: string | null;
  readonly invitePending: boolean;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly inviteError: WriteErrorDecision | null;
  readonly sentRows: readonly SentInvitationRowView[];
  readonly sentInvitationsTotal: number;
  readonly sentInvitationsError: ApiError | null;
  readonly sentNotice: string | null;
  readonly sentInvitationsNextHref: string | null;
  readonly onRoleChange: (role: InviteRole) => void;
  readonly onEmailChange: (value: string) => void;
  readonly onExpiresChange: (value: string) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly onHideToken: () => void;
  readonly onRevokeClick: (invitationId: string) => void;
}

function InvitationRoleField({
  role,
  disabled,
  onRoleChange,
}: {
  readonly role: InviteRole;
  readonly disabled: boolean;
  readonly onRoleChange: (role: InviteRole) => void;
}) {
  return (
    <div className="flex flex-col gap-xs">
      <FieldLabel htmlFor="invitation-role">邀请角色</FieldLabel>
      <select
        id="invitation-role"
        className="glass-select"
        value={role}
        disabled={disabled}
        onChange={(event) => {
          const nextRole = parseInviteRole(event.target.value);
          if (nextRole !== null) onRoleChange(nextRole);
        }}
      >
        {INVITE_ROLE.map((option) => (
          <option key={option} value={option}>
            {roleLabel(option)}
          </option>
        ))}
      </select>
    </div>
  );
}

function InvitationFields(props: MembersInvitationPanelProps) {
  const busyOrDisabled = props.busy || props.disabled;
  return (
    <>
      <InvitationRoleField
        role={props.role}
        disabled={busyOrDisabled}
        onRoleChange={props.onRoleChange}
      />
      <TextField
        id="invitation-email"
        label="被邀请人邮箱"
        type="email"
        value={props.inviteeEmail}
        error={props.inviteErrors.inviteeEmail}
        disabled={busyOrDisabled}
        onChange={(event) => props.onEmailChange(event.target.value)}
      />
      <TextField
        id="invitation-expires"
        label="有效期（小时）"
        inputMode="numeric"
        value={props.expiresInHours}
        error={props.inviteErrors.expiresInHours}
        disabled={busyOrDisabled}
        onChange={(event) => props.onExpiresChange(event.target.value)}
      />
      <FormActions
        pending={props.invitePending}
        submitLabel="创建邀请"
        pendingLabel="创建中…"
        disabled={busyOrDisabled}
      />
    </>
  );
}

function InvitationTokenBox({
  token,
  invitationId,
  onHideToken,
}: {
  readonly token: string | null;
  readonly invitationId: string | null;
  readonly onHideToken: () => void;
}) {
  if (token === null) return null;
  return (
    <div className="space-y-2 rounded-xl border border-accent/60 bg-accent/[0.08] p-4">
      <p className="text-body-sm text-on-surface">
        邀请令牌（仅显示一次，请立即复制保存；离开页面后无法再次查看）：
      </p>
      <code className="block break-all rounded-lg bg-black/25 px-3 py-2 font-mono text-code-sm text-on-surface">
        {token}
      </code>
      {invitationId === null ? null : (
        <p className="text-body-sm text-on-surface-variant">邀请 ID：{invitationId}</p>
      )}
      <Button variant="secondary" size="sm" onClick={onHideToken}>
        我已保存，隐藏令牌
      </Button>
    </div>
  );
}

function InvitationCreateCard(props: MembersInvitationPanelProps) {
  return (
    <Card title="创建邀请">
      <form className="flex flex-col gap-md" onSubmit={props.onSubmit} noValidate>
        <p className="text-body-sm text-on-surface-variant">
          邀请仅支持邮箱身份，角色只能是作者或审稿人；有效期 1–
          {MAX_INVITATION_EXPIRES_HOURS} 小时。创建成功后明文令牌只显示一次。
        </p>
        <InvitationFields {...props} />
        <StatusMessage message={props.inviteNotice} />
        <InvitationTokenBox
          token={props.displayedToken}
          invitationId={props.createdInvitationId}
          onHideToken={props.onHideToken}
        />
        <WriteErrorNotice error={props.inviteError} />
      </form>
    </Card>
  );
}

function SentInvitationRow({
  row,
  disabled,
  onRevokeClick,
}: {
  readonly row: SentInvitationRowView;
  readonly disabled: boolean;
  readonly onRevokeClick: (invitationId: string) => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-outline-variant bg-white/[0.04] px-4 py-3">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-sm">
          <Chip>{row.roleText}</Chip>
          <span className="text-body-md text-on-surface">{row.invitee}</span>
        </div>
        <p className="text-body-sm text-on-surface-variant">
          创建时间（UTC）：{row.createdAt} · 过期时间（UTC）：{row.expiresAt}
        </p>
      </div>
      <Button
        variant="danger"
        size="sm"
        disabled={disabled}
        onClick={() => onRevokeClick(row.invitationId)}
      >
        撤销
      </Button>
    </li>
  );
}

function SentInvitationsCard(props: MembersInvitationPanelProps) {
  return (
    <Card title="发出的待处理邀请">
      {props.sentInvitationsError === null ? (
        <div className="space-y-sm">
          <p className="text-body-sm text-on-surface-variant">
            共 {props.sentInvitationsTotal} 条待处理邀请
          </p>
          {props.sentRows.length === 0 ? (
            <EmptyBlock message="暂无待处理的邀请" />
          ) : (
            <ul className="space-y-sm">
              {props.sentRows.map((row) => (
                <SentInvitationRow
                  key={row.invitationId}
                  row={row}
                  disabled={props.busy || props.disabled}
                  onRevokeClick={props.onRevokeClick}
                />
              ))}
            </ul>
          )}
          <StatusMessage message={props.sentNotice} />
          {props.sentInvitationsNextHref === null ? null : (
            <Link
              href={props.sentInvitationsNextHref}
              className="inline-block link-accent text-body-md"
            >
              下一页
            </Link>
          )}
        </div>
      ) : (
        <ErrorNotice
          code={props.sentInvitationsError.code}
          requestId={props.sentInvitationsError.requestId}
        />
      )}
    </Card>
  );
}

/** 成员页的邀请管理与令牌展示区块（02 §7、03 §5.2、03 §11）。 */
export function MembersInvitationPanel(props: MembersInvitationPanelProps) {
  return (
    <>
      <InvitationCreateCard {...props} />
      <SentInvitationsCard {...props} />
    </>
  );
}
