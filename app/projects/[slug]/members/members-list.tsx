"use client";

import { roleLabel } from "../../../features/contracts/values";
import { EmptyBlock } from "../../../features/ui/blocks";
import { StatusMessage } from "../../../features/write/write-ui";
import type { MemberSummary } from "../../../shared/api/types";
import { Button } from "../../../shared/ui/button";
import { Card } from "../../../shared/ui/card";

interface MemberActionsProps {
  readonly userId: string;
  readonly disabled: boolean;
  readonly onRemoveClick: (userId: string) => void;
  readonly onTransferClick: (userId: string) => void;
}

function MemberActions({ userId, disabled, onRemoveClick, onTransferClick }: MemberActionsProps) {
  return (
    <div className="flex flex-wrap gap-sm">
      <Button variant="danger" size="sm" disabled={disabled} onClick={() => onRemoveClick(userId)}>
        移除成员
      </Button>
      <Button
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={() => onTransferClick(userId)}
      >
        交接所有权
      </Button>
    </div>
  );
}

interface MemberRowProps {
  readonly member: MemberSummary;
  readonly canManage: boolean;
  readonly disabled: boolean;
  readonly onRemoveClick: (userId: string) => void;
  readonly onTransferClick: (userId: string) => void;
}

function MemberRow({
  member,
  canManage,
  disabled,
  onRemoveClick,
  onTransferClick,
}: MemberRowProps) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-sm rounded border border-outline-variant p-sm">
      <span className="text-on-surface">
        {member.display_name.length > 0 ? member.display_name : member.user_id}
      </span>
      <span className="font-mono text-code-sm text-on-surface-variant">{member.user_id}</span>
      <div className="flex flex-wrap gap-sm">
        {member.roles.map((memberRole) => (
          <span key={memberRole} className="text-body-sm text-on-surface-variant">
            {roleLabel(memberRole)}
          </span>
        ))}
      </div>
      {canManage ? (
        <MemberActions
          userId={member.user_id}
          disabled={disabled}
          onRemoveClick={onRemoveClick}
          onTransferClick={onTransferClick}
        />
      ) : null}
    </li>
  );
}

export interface MembersCardProps {
  readonly members: readonly MemberSummary[];
  readonly canManage: boolean;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly memberNotice: string | null;
  readonly onRemoveClick: (userId: string) => void;
  readonly onTransferClick: (userId: string) => void;
}

export function MembersCard({
  members,
  canManage,
  busy,
  disabled,
  memberNotice,
  onRemoveClick,
  onTransferClick,
}: MembersCardProps) {
  return (
    <Card title="成员">
      {members.length === 0 ? (
        <EmptyBlock message="暂未添加成员" />
      ) : (
        <ul className="space-y-sm">
          {members.map((member) => (
            <MemberRow
              key={member.user_id}
              member={member}
              canManage={canManage}
              disabled={busy || disabled}
              onRemoveClick={onRemoveClick}
              onTransferClick={onTransferClick}
            />
          ))}
        </ul>
      )}
      <StatusMessage message={memberNotice} className="mt-sm" />
    </Card>
  );
}
