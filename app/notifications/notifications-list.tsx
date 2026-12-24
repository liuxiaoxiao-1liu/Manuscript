"use client";

import type { NotificationItem } from "../shared/api/types";
import Link from "next/link";
import { useMemo, useState } from "react";

import { notificationTarget } from "../features/notifications/target";
import { Chip } from "../features/ui/blocks";
import { cx } from "../shared/ui/cx";
import { formatUtcDate } from "../shared/format/date";
import { eventTypeLabel } from "../shared/mr/labels";

type FilterKey = "all" | "unread" | "project" | "account";

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "unread", label: "未读" },
  { key: "project", label: "项目类" },
  { key: "account", label: "账号类" },
];

function matchesFilter(item: NotificationItem, filter: FilterKey): boolean {
  if (filter === "all") return true;
  if (filter === "unread") return !item.read;
  if (filter === "project") return item.project_id !== null;
  return item.project_id === null;
}

function NotificationRow({ item }: { readonly item: NotificationItem }) {
  const target = notificationTarget(item);
  // 只展示事件类型文案与时间，不展示标题、正文、成员姓名、项目名（03-frontend §7）。
  const body = (
    <div className="flex items-start gap-3">
      <span
        aria-hidden="true"
        className={cx(
          "mt-1.5 h-2 w-2 shrink-0 rounded-full",
          item.read ? "bg-transparent" : "bg-accent",
        )}
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-body-md font-medium text-on-surface">
            {eventTypeLabel(item.event_type)}
          </span>
          <Chip tone={item.project_id === null ? "neutral" : "moss"}>
            {item.project_id === null ? "账号类" : "项目类"}
          </Chip>
          {item.read ? null : <Chip tone="primary">未读</Chip>}
        </div>
        <p className="mt-1 text-body-sm text-on-surface-subtle">
          {formatUtcDate(item.occurred_at)}
          {target === null ? "" : " · 点击查看关联内容"}
        </p>
      </div>
      {target === null ? null : (
        <span aria-hidden="true" className="text-on-surface-subtle">
          →
        </span>
      )}
    </div>
  );

  if (target === null) {
    return (
      <div className="glass-card rounded-2xl px-5 py-4" data-read={item.read ? "true" : "false"}>
        {body}
      </div>
    );
  }
  return (
    <Link
      href={target}
      className="glass-card block rounded-2xl px-5 py-4 transition-colors hover:border-outline-variant"
      data-read={item.read ? "true" : "false"}
    >
      {body}
    </Link>
  );
}

export function NotificationsList({
  items,
  unreadCount,
  total,
}: {
  readonly items: NotificationItem[];
  readonly unreadCount: number;
  readonly total: number;
}) {
  const [filter, setFilter] = useState<FilterKey>("all");
  const visible = useMemo(
    () => items.filter((item) => matchesFilter(item, filter)),
    [items, filter],
  );

  return (
    <section className="space-y-4" aria-label="通知列表">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="筛选通知"
          className="flex items-center gap-1 rounded-xl border border-outline-variant bg-surface-container-lowest p-1.5 backdrop-blur-md"
        >
          {FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={filter === item.key}
              onClick={() => setFilter(item.key)}
              className={cx(
                "rounded-[10px] border px-3.5 py-1.5 text-body-sm transition-colors",
                filter === item.key
                  ? "border-outline bg-surface-container-high font-semibold text-accent"
                  : "border-transparent text-on-surface-secondary hover:bg-white/[0.07] hover:text-on-surface",
              )}
            >
              {item.label}
              {item.key === "unread" && unreadCount > 0 ? ` ${unreadCount}` : ""}
            </button>
          ))}
        </div>
        <p className="text-body-sm text-on-surface-variant">
          未读 {unreadCount} 条 · 共 {total} 条
        </p>
      </div>

      {visible.length === 0 ? (
        <div className="glass-card rounded-2xl px-4">
          <p className="py-10 text-center text-body-sm text-on-surface-variant">
            {items.length === 0 ? "暂无通知" : "当前筛选下没有通知"}
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {visible.map((item) => (
            <li key={item.notification_id}>
              <NotificationRow item={item} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
