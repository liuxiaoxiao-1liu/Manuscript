import type { ReactNode } from "react";

import { cx } from "./cx";

export interface StatCardProps {
  label: string;
  value: ReactNode;
  hint?: string | undefined;
  className?: string | undefined;
}

/** 指标卡：11 号弱标签 + 24 Bold 数值 + 一行说明（06-design-system「Components」）。 */
export function StatCard({ label, value, hint, className }: StatCardProps) {
  return (
    <div className={cx("glass-card px-4 py-3.5", className)}>
      <p className="text-[11px] font-medium tracking-[0.02em] text-on-surface-variant">{label}</p>
      <p className="mt-1.5 font-sans text-headline-md font-bold leading-none text-on-surface">
        {value}
      </p>
      {hint === undefined ? null : (
        <p className="mt-2 text-[11px] leading-4 text-on-surface-subtle">{hint}</p>
      )}
    </div>
  );
}
