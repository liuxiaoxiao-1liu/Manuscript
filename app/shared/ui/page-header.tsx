import type { ReactNode } from "react";

export interface PageHeaderProps {
  title: ReactNode;
  description?: string | undefined;
  actions?: ReactNode;
}

/** 页面标题区：24 Bold 标题 + 13 辅助说明，操作入口靠右，窄屏堆叠（06-design-system「Layout」）。 */
export function PageHeader({ title, description, actions }: PageHeaderProps) {
  return (
    <header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="font-sans text-headline-md font-bold tracking-tight text-on-surface">
          {title}
        </h1>
        {description === undefined ? null : (
          <p className="text-body-sm text-on-surface-variant">{description}</p>
        )}
      </div>
      {actions === undefined ? null : (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      )}
    </header>
  );
}
