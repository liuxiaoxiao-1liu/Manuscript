"use client";

import { roleLabel } from "../../../features/contracts/values";
import { Chip, EmptyBlock, RoleChip } from "../../../features/ui/blocks";
import { StatusMessage } from "../../../features/write/write-ui";
import type { MemberSummary } from "../../../shared/api/types";
import { Avatar } from "../../../shared/ui/avatar";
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
    <div className="flex flex-wrap justify-end gap-2">
      <Button
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={() => onTransferClick(userId)}
      >
        交接所有权
      </Button>
      <Button variant="danger" size="sm" disabled={disabled} onClick={() => onRemoveClick(userId)}>
        移除成员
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
  const displayName = member.display_name.length > 0 ? member.display_name : member.user_id;
  return (
    <li className="grid grid-cols-1 items-center gap-3 rounded-xl border border-outline-variant bg-white/[0.04] px-4 py-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto_auto]">
      <div className="flex min-w-0 items-center gap-3">
        <Avatar name={displayName} size="md" />
        <div className="min-w-0">
          <p className="truncate text-body-md font-medium text-on-surface">{displayName}</p>
          <p className="truncate font-mono text-code-sm text-on-surface-subtle">{member.user_id}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {member.roles.map((memberRole) => (
          <RoleChip key={memberRole} role={memberRole} />
        ))}
        <span className="sr-only">
          {member.roles.map((memberRole) => roleLabel(memberRole)).join("、")}
        </span>
      </div>
      <span>
        <Chip tone="moss">有效</Chip>
      </span>
      {canManage ? (
        <MemberActions
          userId={member.user_id}
          disabled={disabled}
          onRemoveClick={onRemoveClick}
          onTransferClick={onTransferClick}
        />
      ) : (
        <span className="text-[11px] text-on-surface-subtle md:text-right">仅主编可管理</span>
      )}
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
    <Card
      title={
        <span className="flex items-center gap-2">
          成员
          <span className="rounded-full border border-outline-variant bg-white/[0.05] px-2 text-[11px] font-medium text-on-surface-variant">
            {members.length}
          </span>
        </span>
      }
    >
      <div className="mb-3 hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto_auto] gap-3 border-b border-line pb-2 text-[11px] font-medium tracking-wide text-on-surface-subtle md:grid">
        <span>成员</span>
        <span>角色</span>
        <span>状态</span>
        <span className="text-right">操作</span>
      </div>
      {members.length === 0 ? (
        <EmptyBlock message="暂未添加成员" />
      ) : (
        <ul className="space-y-2">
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
      <StatusMessage message={memberNotice} className="mt-3" />
    </Card>
  );
}
