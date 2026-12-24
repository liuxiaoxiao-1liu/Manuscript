import type { ReactNode } from "react";
import type { ProjectRole } from "@contracts/enums";
import type { ApiError } from "../../shared/api/client";
import { AsyncState } from "../../shared/ui/async-state";
import { Card } from "../../shared/ui/card";
import { cx } from "../../shared/ui/cx";
import { ErrorNotice } from "../../shared/ui/error-notice";
import { PageHeader } from "../../shared/ui/page-header";
import { roleLabel } from "../contracts/values";

// 共享 UI 的 props 只在这里出现一次：共享层契约调整时只改本文件，页面不受影响。
export function PageShell({
  title,
  description,
  children,
}: {
  title: string;
  description?: string | undefined;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto w-full max-w-5xl space-y-lg px-margin py-xl">
      <PageHeader title={title} description={description} />
      {children}
    </main>
  );
}

export function LoadingPage() {
  return (
    <main aria-busy="true" className="mx-auto w-full max-w-5xl space-y-lg px-margin py-xl">
      <div className="space-y-sm">
        <span className="sr-only">加载中…</span>
        <div className="h-8 w-48 animate-pulse rounded bg-surface-container" />
        <div className="h-4 w-72 max-w-full animate-pulse rounded bg-surface-container" />
      </div>
      <div className="space-y-md">
        <div className="h-28 w-full animate-pulse rounded border border-outline-variant bg-surface-container-low" />
        <div className="grid gap-md sm:grid-cols-2">
          <div className="h-24 animate-pulse rounded border border-outline-variant bg-surface-container-low" />
          <div className="h-24 animate-pulse rounded border border-outline-variant bg-surface-container-low" />
        </div>
      </div>
    </main>
  );
}

/** 空态文案由页面按 04-uiux §3.3 传入，共享组件只负责排三态。 */
export function EmptyBlock({ message }: { message: string }) {
  return <AsyncState state="empty" message={message} />;
}

/** 原位错误提示：403 与各类业务码都停在本页，404 由页面转 notFound()（03 §4）。 */
export function FailureBlock({ error }: { error: ApiError }) {
  return (
    <Card>
      <ErrorNotice code={error.code} requestId={error.requestId} />
    </Card>
  );
}

export function Chip({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "primary" | "secondary";
}) {
  const toneClass =
    tone === "primary"
      ? "border-primary text-primary"
      : tone === "secondary"
        ? "border-secondary text-secondary"
        : "border-outline-variant text-on-surface-variant";
  return (
    <span
      className={cx(
        "inline-flex items-center rounded border px-sm py-xs font-sans text-label-md",
        toneClass,
      )}
    >
      {children}
    </span>
  );
}

export function RoleChip({ role }: { role: ProjectRole }) {
  return <Chip>{roleLabel(role)}</Chip>;
}
