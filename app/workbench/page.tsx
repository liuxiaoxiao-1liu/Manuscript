import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { shouldNotFound, shouldRedirectToLogin } from "../features/http/classify";
import { readResource, type ReadResult } from "../features/http/read";
import { Chip, EmptyBlock, FailureBlock, PageShell } from "../features/ui/blocks";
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
import { mrStatusLabel } from "../shared/mr/labels";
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
    <Card title={group.title}>
      <ul className="space-y-sm">
        {group.items.map((entry) => (
          <li key={`${entry.projectSlug}:${entry.mr.mr_id}`}>
            <Link
              href={`/projects/${encodeURIComponent(entry.projectSlug)}/mrs/${encodeURIComponent(entry.mr.mr_id)}`}
              className="block space-y-xs rounded border border-outline-variant p-md underline-offset-4 hover:bg-surface-container-low hover:underline"
            >
              <div className="flex flex-wrap items-center gap-sm">
                <span className="font-serif text-title-md text-primary">{entry.projectName}</span>
                <Chip>
                  {mrStatusLabel(entry.mr.status, entry.mr.viewer_relation, {
                    roundNumber: entry.mr.round_number,
                    ...(entry.mr.close_reason === null
                      ? {}
                      : { closeReason: entry.mr.close_reason }),
                  })}
                </Chip>
                <Chip>第 {entry.mr.round_number} 轮</Chip>
              </div>
              <p className="font-mono text-code-sm text-on-surface-variant">{entry.mr.mr_id}</p>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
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

  return (
    <PageShell title="审稿工作台" description="仅展示被指派审阅的合并请求，按状态分组">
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
