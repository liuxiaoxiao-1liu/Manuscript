import type { ReactNode } from "react";

export interface PageHeaderProps {
  title: string;
  description?: string | undefined;
  actions?: ReactNode;
}

/** 页面标题区：标题用衬线体，操作入口靠右，窄屏堆叠（06-design-system「Layout & Spacing」）。 */
export function PageHeader({ title, description, actions }: PageHeaderProps) {
  return (
    <header className="flex flex-col gap-sm border-b border-outline-variant pb-md md:flex-row md:items-end md:justify-between">
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-headline-md text-on-surface">{title}</h1>
        {description === undefined ? null : (
          <p className="text-body-md text-on-surface-variant">{description}</p>
        )}
      </div>
      {actions === undefined ? null : (
        <div className="flex flex-wrap items-center gap-sm">{actions}</div>
      )}
    </header>
  );
}
