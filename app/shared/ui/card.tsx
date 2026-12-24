import type { ReactNode } from "react";

import { cx } from "./cx";

export interface CardProps {
  title?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
  className?: string | undefined;
}

/** 玻璃容器：半透明石板底 + 象牙细描边 + 背景模糊，见 06-design-system「Components」。 */
export function Card({ title, footer, children, className }: CardProps) {
  return (
    <section className={cx("glass-card p-5", className)}>
      {title === undefined || title === null ? null : (
        <header className="mb-4 border-b border-line pb-3">
          <h2 className="font-sans text-title-md font-semibold text-on-surface">{title}</h2>
        </header>
      )}
      <div className="text-body-sm text-on-surface-secondary">{children}</div>
      {footer === undefined || footer === null ? null : (
        <footer className="mt-4 border-t border-line pt-3 text-body-sm text-on-surface-variant">
          {footer}
        </footer>
      )}
    </section>
  );
}
