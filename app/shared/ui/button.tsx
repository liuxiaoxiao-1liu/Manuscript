import type { ButtonHTMLAttributes, ReactNode } from "react";

import { cx } from "./cx";

export type ButtonVariant = "primary" | "secondary" | "danger" | "quiet";
export type ButtonSize = "sm" | "md";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant | undefined;
  size?: ButtonSize | undefined;
  children?: ReactNode;
}

// 只用语义令牌类（06-design-system frontmatter），不写 hex 与 px 魔法值（07 §11）。
const BASE_CLASSES =
  "inline-flex items-center justify-center gap-sm rounded border font-sans transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: "border-primary bg-primary text-on-primary hover:bg-primary-container",
  secondary:
    "border-outline bg-surface-container-low text-on-surface backdrop-blur-sm hover:bg-surface-container",
  danger: "border-secondary bg-secondary text-on-secondary backdrop-blur-sm hover:bg-tertiary",
  quiet: "border-transparent bg-transparent text-on-surface-variant hover:bg-surface-container",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "px-sm py-xs text-label-md",
  md: "px-md py-sm text-body-md",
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
