import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { shouldNotFound, shouldRedirectToLogin } from "../features/http/classify";
import { readResource, type ReadResult } from "../features/http/read";
import { Chip, EmptyBlock, FailureBlock, PageShell } from "../features/ui/blocks";
import { StatCard } from "../shared/ui/stat-card";
import { StatusChip } from "../shared/ui/status-chip";
import {
  countWorkbenchEntries,
  groupWorkbenchEntries,
  resolveWorkbenchProjectEntries,
  shouldLoadWorkbenchProject,
  type WorkbenchGroup,
  type WorkbenchMrEntry,
} from "../features/workbench/group";
import { buildLoginHref } from "../projects/_lib/page-auth";
import { ApiError, buildListQuery } from "../shared/api/client";
import type { ListEnvelope, MergeRequestListItem, MyProject } from "../shared/api/types";
import { STATUS } from "../features/contracts/values";
import { formatUtcDate } from "../shared/format/date";
import { Card } from "../shared/ui/card";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "审稿工作台",
};

type LoadResult<T> =
  | { readonly kind: "ok"; readonly items: T[] }
  | { readonly kind: "failure"; readonly error: ApiError };

async function loadAllPages<T>(path: string): Promise<LoadResult<T>> {
  const items: T[] = [];
  let cursor: string | null = null;
  let snapshotToken: string | null = null;
  for (;;) {
    const result: ReadResult<ListEnvelope<T>> = await readResource<ListEnvelope<T>>(
      buildListQuery(path, { cursor, snapshotToken }),
    );
    if (result.kind === "failure") {
      return { kind: "failure", error: result.error };
    }
    items.push(...result.data.items);
    if (result.data.next_cursor === null) {
      return { kind: "ok", items };
    }
    cursor = result.data.next_cursor;
    snapshotToken = result.data.snapshot_token;
  }
}

const PROJECT_LOAD_CONCURRENCY = 4;

async function loadWorkbenchEntries(): Promise<LoadResult<WorkbenchMrEntry>> {
  const projects = await loadAllPages<MyProject>("/api/my-projects");
  if (projects.kind === "failure") {
    return projects;
  }
  // 项目 MR 列表并发拉取（限并发 4），结果按原项目顺序归并，避免 N+1 串行拖慢首屏。
  const perProject: (LoadResult<WorkbenchMrEntry> | undefined)[] = new Array(projects.items.length);
  let nextIndex = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = nextIndex;
      nextIndex += 1;
      const project = projects.items[index];
      if (project === undefined) return;
      if (!shouldLoadWorkbenchProject(project)) {
        perProject[index] = { kind: "ok", items: [] };
        continue;
      }
      const mrs = await loadAllPages<MergeRequestListItem>(
        `/api/projects/${encodeURIComponent(project.slug)}/merge-requests`,
      );
      const resolved = resolveWorkbenchProjectEntries(project, mrs);
      perProject[index] =
        resolved.kind === "failure" ? resolved : { kind: "ok", items: resolved.entries };
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(PROJECT_LOAD_CONCURRENCY, projects.items.length) }, () =>
      worker(),
    ),
  );
  const entries: WorkbenchMrEntry[] = [];
  for (const result of perProject) {
    if (result === undefined) continue;
    if (result.kind === "failure") {
      return result;
    }
    entries.push(...result.items);
  }
  return { kind: "ok", items: entries };
}

function WorkbenchGroupCard({ group }: { readonly group: WorkbenchGroup }) {
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          {group.title}
          <span className="rounded-full border border-outline-variant bg-white/[0.05] px-2 text-[11px] font-medium text-on-surface-variant">
            {group.items.length}
          </span>
        </span>
      }
    >
      <ul className="space-y-2">
        {group.items.map((entry) => (
          <li key={`${entry.projectSlug}:${entry.mr.mr_id}`}>
            <Link
              href={`/projects/${encodeURIComponent(entry.projectSlug)}/mrs/${encodeURIComponent(entry.mr.mr_id)}`}
              className="flex flex-col gap-2 rounded-xl border border-outline-variant bg-white/[0.04] px-4 py-3 transition-colors hover:border-outline hover:bg-white/[0.07]"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-sans text-title-md font-semibold text-on-surface">
                  {entry.projectName}
                </span>
                <StatusChip status={entry.mr.status} viewerRelation={entry.mr.viewer_relation} />
                <Chip>第 {entry.mr.round_number} 轮</Chip>
                <span className="ml-auto text-body-sm text-on-surface-subtle">
                  {formatUtcDate(entry.mr.updated_at)}
                </span>
              </div>
              <p className="font-mono text-code-sm text-on-surface-variant">
                合并请求 #{entry.mr.mr_id}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function countForStatus(groups: readonly WorkbenchGroup[], status: string): number {
  return groups.find((group) => group.status === status)?.items.length ?? 0;
}

export default async function WorkbenchPage() {
  const result = await loadWorkbenchEntries();

  if (result.kind === "failure") {
    if (shouldRedirectToLogin(result.error.code)) {
      redirect(buildLoginHref("/workbench"));
    }
    if (shouldNotFound(result.error.code)) notFound();
    return (
      <PageShell title="审稿工作台">
        <FailureBlock error={result.error} />
      </PageShell>
    );
  }

  const groups = groupWorkbenchEntries(result.items);
  const total = countWorkbenchEntries(groups);
  const awaitingReview = countForStatus(groups, STATUS.in_review_awaiting_reviewer);
  const awaitingAuthor = countForStatus(groups, STATUS.in_review_awaiting_author);
  const awaitingMerge =
    countForStatus(groups, STATUS.approved_pending_merge) +
    countForStatus(groups, STATUS.approved_conflicted);
  const merged = countForStatus(groups, STATUS.merged);

  return (
    <PageShell
      title="审稿工作台"
      description="仅展示被指派审阅的合并请求，按状态分组"
      actions={<Chip tone="moss">身份 · 审稿人</Chip>}
    >
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="待我审" value={awaitingReview} hint="等待你给出评审结论" />
        <StatCard label="等待作者" value={awaitingAuthor} hint="已要求修改，等待作者重新提交" />
        <StatCard label="已通过·待合并" value={awaitingMerge} hint="由主编裁决合并进主干" />
        <StatCard label="已通过·已合入" value={merged} hint="已合并或关闭的历史记录" />
      </div>
      <p className="text-body-sm text-on-surface-variant">共 {total} 条合并请求</p>
      {total === 0 ? (
        <EmptyBlock message="暂无待审的合并请求" />
      ) : (
        groups
          .filter((group) => group.items.length > 0)
          .map((group) => <WorkbenchGroupCard key={group.status} group={group} />)
      )}
    </PageShell>
  );
}
