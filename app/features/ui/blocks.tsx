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
  actions,
  children,
}: {
  title: ReactNode;
  description?: string | undefined;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-5">
      <PageHeader title={title} description={description} actions={actions} />
      {children}
    </div>
  );
}

/** 页面骨架屏：工作区内容由 AppShell 提供外边距，这里只负责内容形状。 */
export function LoadingPage() {
  return (
    <div aria-busy="true" className="space-y-5">
      <div className="space-y-2">
        <span className="sr-only">加载中…</span>
        <div className="h-7 w-48 animate-pulse rounded bg-surface-container" />
        <div className="h-3.5 w-72 max-w-full animate-pulse rounded bg-surface-container" />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((key) => (
          <div key={key} className="glass-card h-24 animate-pulse p-4" />
        ))}
      </div>
      <div className="glass-card h-40 animate-pulse" />
      <div className="glass-card h-56 animate-pulse" />
    </div>
  );
}

/** 空态文案由页面按 04-uiux §3.3 传入，共享组件只负责排三态。 */
export function EmptyBlock({ message }: { message: string }) {
  return (
    <div className="glass-card px-4">
      <AsyncState state="empty" message={message} />
    </div>
  );
}

/** 原位错误提示：403 与各类业务码都停在本页，404 由页面转 notFound()（03 §4）。 */
export function FailureBlock({ error }: { error: ApiError }) {
  return (
    <Card>
      <ErrorNotice code={error.code} requestId={error.requestId} />
    </Card>
  );
}

export type ChipTone =
  "neutral" | "primary" | "secondary" | "accent" | "amber" | "violet" | "moss" | "danger";

const CHIP_TONE_CLASSES: Record<ChipTone, string> = {
  neutral: "border-outline-variant bg-white/[0.05] text-on-surface-secondary",
  primary: "border-on-surface/40 bg-white/[0.05] text-on-surface",
  secondary: "border-secondary/60 bg-white/[0.05] text-on-secondary-fixed",
  accent: "border-accent/60 bg-white/[0.05] text-accent",
  amber: "border-amber-line/60 bg-white/[0.05] text-amber-text",
  violet: "border-violet-line/60 bg-white/[0.05] text-violet-text",
  moss: "border-moss-line/60 bg-white/[0.05] text-moss-text",
  danger: "border-secondary/70 bg-secondary-fixed text-on-secondary-fixed",
};

export function Chip({ children, tone = "neutral" }: { children: ReactNode; tone?: ChipTone }) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-[8px] border px-2 py-[2px] font-sans text-[11px] font-semibold leading-4 backdrop-blur-sm",
        CHIP_TONE_CLASSES[tone],
      )}
    >
      {children}
    </span>
  );
}

const ROLE_TONES: Record<ProjectRole, ChipTone> = {
  OWNER: "primary",
  AUTHOR: "violet",
  REVIEWER: "moss",
  READER: "neutral",
};

export function RoleChip({ role }: { role: ProjectRole }) {
  return <Chip tone={ROLE_TONES[role]}>{roleLabel(role)}</Chip>;
}

export type BannerTone = "info" | "warn" | "success" | "danger";

const BANNER_TONE_CLASSES: Record<BannerTone, string> = {
  info: "border-outline-variant bg-white/[0.05] text-on-surface-secondary",
  warn: "border-amber-line/60 bg-amber-line/15 text-amber-text",
  success: "border-moss-line/70 bg-primary-fixed text-moss-text",
  danger: "border-secondary/70 bg-secondary-fixed text-on-secondary-fixed",
};

/** 页面级横幅提示（权限说明、状态提醒、冲突警告），见 06-design-system「Banners」。 */
export function Banner({
  tone = "info",
  className,
  children,
}: {
  tone?: BannerTone;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div
      role="status"
      className={cx(
        "rounded-md border px-4 py-3 text-body-sm backdrop-blur-sm",
        BANNER_TONE_CLASSES[tone],
        className,
      )}
    >
      {children}
    </div>
  );
}
