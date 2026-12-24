"use client";

import { useEffect, type ReactNode } from "react";

import { cx } from "./cx";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string | undefined;
  children: ReactNode;
  footer?: ReactNode;
  /** Tailwind 宽度类，默认 600px。 */
  widthClassName?: string | undefined;
}

/**
 * 居中玻璃弹窗：遮罩 + 背景模糊 + Esc 关闭 + 背景滚动锁定（06-design-system「Modal」）。
 * 仅用于邀请成员、评审操作等短表单；关闭仅通过右上角 X / Esc / 取消按钮触发。
 */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  widthClassName = "max-w-[600px]",
}: ModalProps) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx(
          "glass-card-strong flex max-h-[90vh] w-full flex-col rounded-2xl p-6 shadow-[0_24px_60px_-20px_var(--color-btn-shadow)]",
          widthClassName,
        )}
      >
        <header className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="font-sans text-headline-sm font-bold text-on-surface">{title}</h2>
            {subtitle === undefined ? null : (
              <p className="text-body-sm text-on-surface-variant">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="rounded p-1 text-body-md text-on-surface-variant transition-colors hover:bg-white/[0.08] hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            ✕
          </button>
        </header>
        <div className="mt-5 flex-1 overflow-y-auto pr-1">
          <div className="border-t border-line pt-4">{children}</div>
        </div>
        {footer === undefined ? null : (
          <footer className="mt-5 flex items-center justify-end gap-2 border-t border-line pt-4">
            {footer}
          </footer>
        )}
      </div>
    </div>
  );
}
