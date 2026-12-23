import type { ReactNode } from "react";

import { cx } from "./cx";

export interface CardProps {
  title?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
  className?: string | undefined;
}

/** 玻璃容器：半透明暗底 + 象牙细描边 + 背景模糊，见 06-design-system「Components」。 */
export function Card({ title, footer, children, className }: CardProps) {
  return (
    <section
      className={cx(
        "rounded-lg border border-outline-variant bg-surface-container-lowest p-lg backdrop-blur-md",
        className,
      )}
    >
      {title === undefined || title === null ? null : (
        <header className="mb-md border-b border-outline-variant pb-sm">
          <h2 className="font-serif text-title-md text-on-surface">{title}</h2>
        </header>
      )}
      <div className="text-body-md text-on-surface">{children}</div>
      {footer === undefined || footer === null ? null : (
        <footer className="mt-md border-t border-outline-variant pt-sm">{footer}</footer>
      )}
    </section>
  );
}
