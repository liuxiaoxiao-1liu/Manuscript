import type { ButtonHTMLAttributes, ReactNode } from "react";

import { cx } from "./cx";

export type ButtonVariant = "primary" | "secondary" | "danger" | "success" | "quiet";
export type ButtonSize = "sm" | "md";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant | undefined;
  size?: ButtonSize | undefined;
  children?: ReactNode;
}

// 只用语义令牌类（06-design-system frontmatter），不写 hex 与 px 魔法值（07 §11）。
const BASE_CLASSES =
  "inline-flex items-center justify-center gap-sm rounded border font-sans font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 disabled:active:translate-y-0";

// 玻璃按钮四层光影：顶部高光 + 同色底 + 底部投影 + 1px 柔光描边（06 §Components）。
const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "border-white/55 bg-primary text-on-primary shadow-[0_10px_18px_-10px_var(--color-btn-shadow)] hover:bg-primary-container",
  secondary:
    "border-outline bg-white/[0.07] text-on-surface backdrop-blur-sm shadow-[0_8px_14px_-8px_var(--color-btn-shadow-soft)] hover:bg-white/[0.12]",
  danger:
    "border-secondary/70 bg-secondary/25 text-on-secondary-fixed backdrop-blur-sm hover:bg-secondary/35",
  success:
    "border-moss-line/70 bg-primary-fixed text-on-primary-fixed backdrop-blur-sm hover:bg-primary-fixed-dim",
  quiet:
    "border-transparent bg-transparent text-on-surface-variant hover:bg-white/[0.07] active:translate-y-0",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-9 px-3 text-body-sm",
  md: "h-11 px-4 text-body-sm",
};

export function Button({
  variant = "secondary",
  size = "md",
  className,
  type = "button",
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      // 默认 button：避免在表单里被当成提交按钮误触发写操作。
      type={type}
      className={cx(BASE_CLASSES, VARIANT_CLASSES[variant], SIZE_CLASSES[size], className)}
      {...rest}
    >
      {children}
    </button>
  );
}
