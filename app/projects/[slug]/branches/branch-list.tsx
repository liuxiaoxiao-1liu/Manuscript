"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { STATUS } from "../../../features/contracts/values";
import { Chip, EmptyBlock } from "../../../features/ui/blocks";
import type { BranchListItem } from "../../../shared/api/types";
import { formatUtcDateTime } from "../../../shared/format/date";
import { mrStatusLabel } from "../../../shared/mr/labels";
import { Card } from "../../../shared/ui/card";

function BranchLatestMrLinks({
  base,
  branch,
}: {
  readonly base: string;
  readonly branch: BranchListItem;
}) {
  return (
    <div className="flex flex-wrap items-center gap-sm">
      {branch.latest_mr === null ? (
        <span className="text-body-sm text-on-surface-variant">暂无关联合并请求</span>
      ) : (
        <>
          <Chip>{mrStatusLabel(branch.latest_mr.status)}</Chip>
          <Chip>第 {branch.latest_mr.round_number} 轮</Chip>
          <span className="font-mono text-code-sm text-on-surface-variant">
            {branch.latest_mr.mr_id}
          </span>
        </>
      )}
      <span className="ml-auto flex flex-wrap items-center gap-md">
        {branch.writable ? (
          <Link
            href={`${base}/branches/${encodeURIComponent(branch.branch_id)}`}
            className="text-body-sm text-primary underline-offset-4 hover:underline"
          >
            打开编辑器
          </Link>
        ) : null}
        {branch.latest_mr === null ? null : branch.latest_mr.status ===
          STATUS.approved_conflicted ? (
          <Link
            href={`${base}/mrs/${encodeURIComponent(branch.latest_mr.mr_id)}/conflicts`}
            className="text-body-sm text-primary underline-offset-4 hover:underline"
          >
            查看冲突
          </Link>
        ) : (
          <Link
            href={`${base}/mrs/${encodeURIComponent(branch.latest_mr.mr_id)}`}
            className="text-body-sm text-primary underline-offset-4 hover:underline"
          >
            查看合并请求
          </Link>
        )}
      </span>
    </div>
  );
}

function BranchRow({ slug, branch }: { readonly slug: string; readonly branch: BranchListItem }) {
  const base = `/projects/${encodeURIComponent(slug)}`;
  return (
    <Card>
      <div className="flex flex-col gap-sm">
        <div className="flex flex-wrap items-center gap-sm">
          <span className="font-mono text-code-sm text-on-surface">{branch.name}</span>
          {branch.abandoned_mark ? <Chip tone="secondary">作者已离开·只读</Chip> : null}
          {branch.writable ? <Chip tone="primary">可编辑</Chip> : <Chip>只读</Chip>}
        </div>
        <p className="text-body-sm text-on-surface-variant">
          创建者 {branch.owner_display_name} · 创建于 {formatUtcDateTime(branch.created_at)} UTC
        </p>
        <BranchLatestMrLinks base={base} branch={branch} />
      </div>
    </Card>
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
    <div className="space-y-sm">
      <input
        type="search"
        aria-label="搜索分支名"
        placeholder="搜索分支名…"
        value={query}
        className="w-full rounded border border-outline-variant bg-surface-container-low px-md py-sm text-body-md text-on-surface backdrop-blur-sm placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        onChange={(event) => setQuery(event.target.value)}
      />
      {filtered.length === 0 ? (
        <EmptyBlock message="暂无分支" />
      ) : (
        <ul className="space-y-sm">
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
