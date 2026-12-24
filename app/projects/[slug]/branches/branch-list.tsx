"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { STATUS } from "../../../features/contracts/values";
import { Chip, EmptyBlock } from "../../../features/ui/blocks";
import type { BranchListItem } from "../../../shared/api/types";
import { formatUtcDateTime } from "../../../shared/format/date";
import { mrStatusLabel } from "../../../shared/mr/labels";
import { Button } from "../../../shared/ui/button";
import { StatusChip } from "../../../shared/ui/status-chip";

function BranchLatestMrLinks({
  base,
  branch,
}: {
  readonly base: string;
  readonly branch: BranchListItem;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {branch.latest_mr === null ? (
        <span className="text-body-sm text-on-surface-subtle">暂无关联合并请求</span>
      ) : (
        <>
          <StatusChip status={branch.latest_mr.status} />
          <Chip>第 {branch.latest_mr.round_number} 轮</Chip>
          <span className="font-mono text-code-sm text-on-surface-variant">
            #{branch.latest_mr.mr_id}
          </span>
        </>
      )}
      <span className="ml-auto flex flex-wrap items-center gap-2">
        {branch.writable ? (
          <Link href={`${base}/branches/${encodeURIComponent(branch.branch_id)}`}>
            <Button variant="secondary" size="sm">
              打开编辑器
            </Button>
          </Link>
        ) : null}
        {branch.latest_mr === null ? null : branch.latest_mr.status ===
          STATUS.approved_conflicted ? (
          <Link href={`${base}/mrs/${encodeURIComponent(branch.latest_mr.mr_id)}/conflicts`}>
            <Button variant="secondary" size="sm">
              查看冲突
            </Button>
          </Link>
        ) : (
          <Link href={`${base}/mrs/${encodeURIComponent(branch.latest_mr.mr_id)}`}>
            <Button variant="secondary" size="sm">
              查看合并请求
            </Button>
          </Link>
        )}
      </span>
    </div>
  );
}

function BranchRow({ slug, branch }: { readonly slug: string; readonly branch: BranchListItem }) {
  const base = `/projects/${encodeURIComponent(slug)}`;
  return (
    <div className="glass-card rounded-2xl px-5 py-4">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-body-md font-medium text-on-surface">{branch.name}</span>
          {branch.abandoned_mark ? <Chip tone="secondary">作者已离开·只读</Chip> : null}
          {branch.writable ? <Chip tone="moss">可编辑</Chip> : <Chip>只读</Chip>}
          {branch.latest_mr === null ? null : (
            <span className="text-[11px] text-on-surface-subtle">
              {mrStatusLabel(branch.latest_mr.status)}
            </span>
          )}
        </div>
        <p className="text-body-sm text-on-surface-variant">
          创建者 {branch.owner_display_name} · 基于 main · 创建于{" "}
          {formatUtcDateTime(branch.created_at)} UTC
        </p>
        <BranchLatestMrLinks base={base} branch={branch} />
      </div>
    </div>
  );
}

export function BranchList({
  slug,
  items,
}: {
  readonly slug: string;
  readonly items: readonly BranchListItem[];
}) {
  const [query, setQuery] = useState("");
  const keyword = query.trim().toLowerCase();
  // 03 §5.4：搜索只过滤当前页已返回条目，不改变服务端分页与 total。
  const filtered = useMemo(
    () =>
      keyword.length === 0
        ? items
        : items.filter((branch) => branch.name.toLowerCase().includes(keyword)),
    [items, keyword],
  );

  if (items.length === 0) {
    return <EmptyBlock message="暂无分支" />;
  }

  return (
    <div className="space-y-3">
      <input
        type="search"
        aria-label="搜索分支名"
        placeholder="搜索分支名…"
        value={query}
        className="glass-input h-10 w-full sm:w-[280px]"
        onChange={(event) => setQuery(event.target.value)}
      />
      {filtered.length === 0 ? (
        <EmptyBlock message="暂无分支" />
      ) : (
        <ul className="space-y-2.5">
          {filtered.map((branch) => (
            <li key={branch.branch_id}>
              <BranchRow slug={slug} branch={branch} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
