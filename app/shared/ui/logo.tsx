import Link from "next/link";

import { cx } from "./cx";

export interface LogoProps {
  /** 是否显示第二行「墨章工作台」（登录页/侧栏显示，公开页仅显示 Manuscript）。 */
  subtitle?: boolean | undefined;
  size?: "sm" | "md" | undefined;
  className?: string | undefined;
  href?: string | undefined;
}

/** 品牌标识：陶土红圆角方块 M + 两行字标（06-design-system「Brand & Style」）。 */
export function Logo({ subtitle = true, size = "md", className, href = "/" }: LogoProps) {
  const badge =
    size === "sm" ? "h-[30px] w-[30px] rounded-lg text-[15px]" : "h-8 w-8 rounded-lg text-base";
  const brand = size === "sm" ? "text-[15px]" : "text-base";
  return (
    <Link
      href={href}
      className={cx("inline-flex items-center gap-2.5 no-underline", className)}
      aria-label="Manuscript 首页"
    >
      <span
        className={cx(
          "inline-flex shrink-0 items-center justify-center bg-brand/90 font-sans font-bold text-on-surface",
          badge,
        )}
      >
        M
      </span>
      <span className="flex flex-col leading-none">
        <span className={cx("font-sans font-semibold tracking-tight text-on-surface", brand)}>
          Manuscript
        </span>
        {subtitle ? (
          <span className="mt-1 font-sans text-[10px] font-normal text-on-surface-subtle">
            墨章工作台
          </span>
        ) : null}
      </span>
    </Link>
  );
}
