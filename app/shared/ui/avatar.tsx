import { cx } from "./cx";

export interface AvatarProps {
  name: string;
  size?: "sm" | "md" | "lg" | undefined;
  className?: string | undefined;
}

const SIZE_CLASSES = {
  sm: "h-7 w-7 text-[11px]",
  md: "h-8 w-8 text-xs",
  lg: "h-10 w-10 text-sm",
} as const;

/** 姓名首字头像：圆形、白色 14% 底 + 细描边，用于侧栏、表格与评论。 */
export function Avatar({ name, size = "md", className }: AvatarProps) {
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? "M";
  return (
    <span
      aria-hidden="true"
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-full border border-outline-variant bg-white/[0.14] font-sans font-semibold text-on-surface-secondary",
        SIZE_CLASSES[size],
        className,
      )}
    >
      {initial}
    </span>
  );
}
