"use client";

// 写操作共享的小型展示件：错误提示、二次确认条、只读提示。
// 样式只用 06-design-system 生成的语义令牌类，不写 hex/px 魔法值（07 §11）。

import { useEffect, useRef, type ReactNode } from "react";

import { Button } from "../../shared/ui/button";
import { ErrorNotice } from "../../shared/ui/error-notice";
import { cx } from "../../shared/ui/cx";
import type { WriteErrorDecision } from "./error-routing";

export const WRITE_INPUT_CLASSES =
  "w-full rounded border border-outline-variant bg-surface-container-low px-md py-sm text-body-md text-on-surface backdrop-blur-sm placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50";

export function WriteErrorNotice({ error }: { readonly error: WriteErrorDecision | null }) {
  if (error === null || error.kind === "login" || error.kind === "notFound") {
    return null;
  }
  return <ErrorNotice code={error.code} requestId={error.requestId} message={error.message} />;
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
  const confirmRef = useRef<HTMLDivElement | null>(null);

  // 可访问性：出现时把焦点移入确认区，Esc 视为取消；卸载后焦点回到先前元素。
  useEffect(() => {
    const previous = document.activeElement;
    confirmRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  return (
    <div
      ref={confirmRef}
      role="alertdialog"
      aria-modal="true"
      aria-label="二次确认"
      className="flex flex-col gap-sm rounded border border-secondary bg-secondary-fixed p-md text-body-sm text-on-secondary-fixed"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onCancel();
        }
      }}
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

export function ReadOnlyNotice({ children }: { readonly children: ReactNode }) {
  return (
    <p
      role="status"
      className="rounded border border-outline-variant bg-surface-container-low p-md text-body-sm text-on-surface-variant"
    >
      {children}
    </p>
  );
}

export function FormFieldError({
  id,
  message,
}: {
  readonly id: string;
  readonly message: string | undefined;
}) {
  if (message === undefined) {
    return null;
  }
  return (
    <p id={id} role="alert" className="text-body-sm text-secondary">
      {message}
    </p>
  );
}

export function FieldLabel({
  htmlFor,
  children,
}: {
  readonly htmlFor: string;
  readonly children: ReactNode;
}) {
  return (
    <label htmlFor={htmlFor} className="text-label-md text-on-surface-variant">
      {children}
    </label>
  );
}

export function FormActions({
  pending,
  submitLabel,
  pendingLabel,
  disabled,
  onCancel,
}: {
  readonly pending: boolean;
  readonly submitLabel: string;
  readonly pendingLabel: string;
  readonly disabled: boolean;
  readonly onCancel?: (() => void) | undefined;
}) {
  return (
    <div className="flex flex-wrap gap-sm">
      <Button type="submit" variant="primary" disabled={disabled || pending}>
        {pending ? pendingLabel : submitLabel}
      </Button>
      {onCancel === undefined ? null : (
        <Button variant="secondary" disabled={pending} onClick={onCancel}>
          取消
        </Button>
      )}
    </div>
  );
}

export function StatusMessage({
  message,
  className,
}: {
  message: string | null;
  className?: string;
}) {
  if (message === null) {
    return null;
  }
  return (
    <p
      role="status"
      aria-live="polite"
      className={cx("text-body-sm text-on-surface-variant", className)}
    >
      {message}
    </p>
  );
}
