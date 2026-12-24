"use client";

import type { ActionErrorDecision } from "../../../../features/mr/action-error";
import { Button } from "../../../../shared/ui/button";
import { ErrorNotice } from "../../../../shared/ui/error-notice";

const INPUT_CLASSES =
  "w-full rounded border border-outline-variant bg-surface-container-low px-md py-sm text-body-md text-on-surface backdrop-blur-sm placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50";

export function ActionErrorArea({
  error,
  inputError,
}: {
  readonly error: ActionErrorDecision | null;
  readonly inputError: string | null;
}) {
  if (error !== null && error.inline) {
    return <ErrorNotice code={error.code} requestId={error.requestId} message={error.message} />;
  }
  if (inputError !== null) {
    return (
      <p role="alert" className="text-body-sm text-secondary">
        {inputError}
      </p>
    );
  }
  return null;
}

export function AssigneeInput({
  value,
  pending,
  onChange,
  onSubmit,
  onCancel,
}: {
  readonly value: string;
  readonly pending: boolean;
  readonly onChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <div className="flex flex-col gap-xs rounded border border-outline-variant p-md">
      <label htmlFor="mr-assignee-id" className="text-label-md text-on-surface-variant">
        审稿人用户 ID
      </label>
      <input
        id="mr-assignee-id"
        className={INPUT_CLASSES}
        value={value}
        disabled={pending}
        placeholder="用户 ID"
        onChange={(event) => onChange(event.target.value)}
      />
      <p className="text-body-sm text-on-surface-variant">
        页面未接入成员候选人列表数据源，请填写本项目有效成员的用户 ID。
      </p>
      <div className="flex flex-wrap gap-sm">
        <Button
          variant="primary"
          size="sm"
          disabled={pending || value.trim().length === 0}
          onClick={onSubmit}
        >
          确认
        </Button>
        <Button variant="secondary" size="sm" disabled={pending} onClick={onCancel}>
          取消
        </Button>
      </div>
    </div>
  );
}

export interface CollaboratorPanelProps {
  readonly pending: boolean;
  readonly addUserId: string;
  readonly removeUserId: string;
  readonly onAddUserIdChange: (value: string) => void;
  readonly onRemoveUserIdChange: (value: string) => void;
  readonly onAdd: () => void;
  readonly onRemove: () => void;
}

interface CollaboratorInputRowProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly pending: boolean;
  readonly buttonVariant: "primary" | "danger";
  readonly buttonLabel: string;
  readonly onChange: (value: string) => void;
  readonly onClick: () => void;
}

function CollaboratorInputRow({
  id,
  label,
  value,
  pending,
  buttonVariant,
  buttonLabel,
  onChange,
  onClick,
}: CollaboratorInputRowProps) {
  return (
    <div className="flex flex-col gap-xs">
      <label htmlFor={id} className="text-label-md text-on-surface-variant">
        {label}
      </label>
      <input
        id={id}
        className={INPUT_CLASSES}
        value={value}
        disabled={pending}
        placeholder="用户 ID"
        onChange={(event) => onChange(event.target.value)}
      />
      <div>
        <Button
          variant={buttonVariant}
          size="sm"
          disabled={pending || value.trim().length === 0}
          onClick={onClick}
        >
          {buttonLabel}
        </Button>
      </div>
    </div>
  );
}

export function CollaboratorPanel({
  pending,
  addUserId,
  removeUserId,
  onAddUserIdChange,
  onRemoveUserIdChange,
  onAdd,
  onRemove,
}: CollaboratorPanelProps) {
  return (
    <div className="space-y-sm rounded border border-outline-variant p-md">
      <h3 className="text-label-md text-on-surface">协作管理</h3>
      <p className="text-body-sm text-on-surface-variant">
        页面未接入成员列表与当前协作者列表（MR 详情 DTO 不含 collaborator_ids），请填写用户 ID
        增删；移除需二次确认。
      </p>
      <CollaboratorInputRow
        id="mr-collaborator-add"
        label="添加协作者（用户 ID）"
        value={addUserId}
        pending={pending}
        buttonVariant="primary"
        buttonLabel="添加"
        onChange={onAddUserIdChange}
        onClick={onAdd}
      />
      <CollaboratorInputRow
        id="mr-collaborator-remove"
        label="移除协作者（用户 ID）"
        value={removeUserId}
        pending={pending}
        buttonVariant="danger"
        buttonLabel="移除"
        onChange={onRemoveUserIdChange}
        onClick={onRemove}
      />
    </div>
  );
}

// 二次确认条统一复用写操作共享组件，避免两份实现漂移（03-frontend §11）。
export { ConfirmBar } from "../../../../features/write/write-ui";
