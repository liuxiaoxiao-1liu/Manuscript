"use client";

import type { MergeRequestListItem } from "../../../shared/api/types";
import Link from "next/link";
import { useMemo, useState } from "react";

import { STATUS } from "../../../features/contracts/values";
import { viewerRelationLabel } from "../../../features/mr/relation";
import { Chip, EmptyBlock } from "../../../features/ui/blocks";
import { cx } from "../../../shared/ui/cx";
import { formatUtcDateTime } from "../../../shared/format/date";
import { StatusChip } from "../../../shared/ui/status-chip";

type FilterKey = "all" | "reviewing" | "revision" | "approved" | "conflict";

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "reviewing", label: "待审" },
  { key: "revision", label: "待修改" },
  { key: "approved", label: "已通过" },
  { key: "conflict", label: "冲突" },
];

const IN_REVIEW = new Set<string>([
  STATUS.pending_assignment,
  STATUS.in_review_awaiting_reviewer,
  STATUS.in_review_awaiting_author,
]);

function matchesFilter(mr: MergeRequestListItem, filter: FilterKey): boolean {
  if (filter === "all") return true;
  if (filter === "reviewing") return IN_REVIEW.has(mr.status);
  if (filter === "revision") return mr.status === STATUS.in_review_awaiting_author;
  if (filter === "approved") {
    return mr.status === STATUS.approved_pending_merge || mr.status === STATUS.approved_self;
  }
  return mr.status === STATUS.approved_conflicted;
}

function MergeRequestRow({
  slug,
  mr,
}: {
  readonly slug: string;
  readonly mr: MergeRequestListItem;
}) {
  const href = `/projects/${encodeURIComponent(slug)}/mrs/${encodeURIComponent(mr.mr_id)}`;
  return (
    <li>
      <Link
        href={href}
        className="glass-card grid grid-cols-1 items-center gap-3 rounded-2xl px-5 py-4 transition-colors hover:border-outline-variant md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto_auto]"
      >
        <div className="min-w-0">
          <p className="truncate font-sans text-title-md font-semibold text-on-surface">
            合并请求 <span className="font-mono text-code-sm">#{mr.mr_id}</span>
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-body-sm text-on-surface-subtle">
            <span>第 {mr.round_number} 轮</span>
            <span>·</span>
            <span>身份：{viewerRelationLabel(mr.viewer_relation)}</span>
            {mr.self_review ? (
              <>
                <span>·</span>
                <Chip tone="secondary">自审</Chip>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* 状态文案按 mrStatusLabel 取 04 §3.1 身份专属措辞，判断条件只用枚举值（03 §10）。 */}
          <StatusChip status={mr.status} viewerRelation={mr.viewer_relation} />
        </div>
        <span className="text-body-sm text-on-surface-variant">
          更新于 {formatUtcDateTime(mr.updated_at)} UTC
        </span>
        <span aria-hidden="true" className="hidden text-on-surface-subtle md:inline">
          →
        </span>
      </Link>
    </li>
  );
}

export function MergeRequestList({
  slug,
  items,
}: {
  readonly slug: string;
  readonly items: readonly MergeRequestListItem[];
}) {
  const [filter, setFilter] = useState<FilterKey>("all");
  const [query, setQuery] = useState("");

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((mr) => {
      if (!matchesFilter(mr, filter)) return false;
      if (needle.length === 0) return true;
      return mr.mr_id.toLowerCase().includes(needle);
    });
  }, [items, filter, query]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="筛选合并请求"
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
            </button>
          ))}
        </div>
        <input
          type="search"
          aria-label="搜索合并请求编号"
          placeholder="搜索合并请求编号…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="glass-input h-10 w-full sm:w-[240px]"
        />
      </div>
      {visible.length === 0 ? (
        <EmptyBlock message="暂无合并请求" />
      ) : (
        <ul className="space-y-2">
          {visible.map((mr) => (
            <MergeRequestRow key={mr.mr_id} slug={slug} mr={mr} />
          ))}
        </ul>
      )}
    </div>
  );
}
