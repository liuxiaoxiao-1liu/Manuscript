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
      <div className="flex flex-col gap-xs">
        <label htmlFor="mr-collaborator-add" className="text-label-md text-on-surface-variant">
          添加协作者（用户 ID）
        </label>
        <input
          id="mr-collaborator-add"
          className={INPUT_CLASSES}
          value={addUserId}
          disabled={pending}
          placeholder="用户 ID"
          onChange={(event) => onAddUserIdChange(event.target.value)}
        />
        <div>
          <Button
            variant="primary"
            size="sm"
            disabled={pending || addUserId.trim().length === 0}
            onClick={onAdd}
          >
            添加
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-xs">
        <label htmlFor="mr-collaborator-remove" className="text-label-md text-on-surface-variant">
          移除协作者（用户 ID）
        </label>
        <input
          id="mr-collaborator-remove"
          className={INPUT_CLASSES}
          value={removeUserId}
          disabled={pending}
          placeholder="用户 ID"
          onChange={(event) => onRemoveUserIdChange(event.target.value)}
        />
        <div>
          <Button
            variant="danger"
            size="sm"
            disabled={pending || removeUserId.trim().length === 0}
            onClick={onRemove}
          >
            移除
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ConfirmBar({
  message,
  pending,
  onConfirm,
  onCancel,
}: {
  readonly message: string;
  readonly pending: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <div
      role="alertdialog"
      aria-label="二次确认"
      className="flex flex-col gap-sm rounded border border-secondary bg-secondary-fixed p-md text-body-sm text-on-secondary-fixed"
    >
      <p>{message}</p>
      <div className="flex flex-wrap gap-sm">
        <Button variant="danger" size="sm" disabled={pending} onClick={onConfirm}>
          确认
        </Button>
        <Button variant="secondary" size="sm" disabled={pending} onClick={onCancel}>
          取消
        </Button>
      </div>
    </div>
  );
}
