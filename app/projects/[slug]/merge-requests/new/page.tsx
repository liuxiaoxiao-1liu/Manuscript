import type { Metadata } from "next";
import Link from "next/link";

import { readResource } from "../../../../features/http/read";
import { PageShell } from "../../../../features/ui/blocks";
import { buildListQuery } from "../../../../shared/api/client";
import type { BranchListResult, ProjectOverview } from "../../../../shared/api/types";
import { Card } from "../../../../shared/ui/card";
import { ProjectTabs } from "../../../../shared/ui/project-tabs";
import { renderPageFailure } from "../../../_lib/page-failure";
import { NewMrForm } from "./new-mr-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "新建合并请求",
};

const PRE_CHECKS = [
  "来源分支必须由你创建且可写。",
  "分支内容需至少有一次保存的草稿或提交。",
  "同一分支重复发起合并请求时按规则处理。",
];

function NewMergeRequestGuide({ slug }: { readonly slug: string }) {
  return (
    <>
      <Card title="合并流程">
        <ol className="space-y-3">
          {["提交合并请求（当前）", "同行评审", "主编合入主干"].map((label, index) => (
            <li key={label} className="flex items-center gap-3 text-body-sm">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-outline-variant bg-white/[0.06] font-mono text-[11px] text-accent">
                {index + 1}
              </span>
              <span
                className={
                  index === 0 ? "font-semibold text-on-surface" : "text-on-surface-variant"
                }
              >
                {label}
              </span>
            </li>
          ))}
        </ol>
      </Card>
      <Card title="合并前检查">
        <ul className="space-y-2">
          {PRE_CHECKS.map((line) => (
            <li key={line} className="flex gap-2 text-body-sm text-on-surface-variant">
              <span
                aria-hidden="true"
                className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-outline"
              />
              {line}
            </li>
          ))}
        </ul>
      </Card>
      <Card title="规则提示">
        <ul className="list-disc space-y-1.5 pl-4 text-body-sm text-on-surface-variant">
          <li>主干仅能通过合并请求写入，任何角色不可直接编辑主干。</li>
          <li>作者可撤回自己发起的合并请求。</li>
          <li>提交后将生成第 1 轮评审。</li>
          <li>指派审稿人由主编在合并请求详情中执行。</li>
        </ul>
        <p className="mt-3">
          <Link
            href={`/projects/${encodeURIComponent(slug)}/merge-requests`}
            className="link-accent text-body-sm"
          >
            返回合并请求列表
          </Link>
        </p>
      </Card>
    </>
  );
}

export default async function NewMergeRequestPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const basePath = `/projects/${encodeURIComponent(slug)}/merge-requests/new`;
  const [overviewResult, branchesResult] = await Promise.all([
    readResource<ProjectOverview>(`/api/projects/${encodeURIComponent(slug)}`),
    readResource<BranchListResult>(
      buildListQuery(`/api/projects/${encodeURIComponent(slug)}/branches`, { pageSize: 100 }),
    ),
  ]);
  for (const result of [overviewResult, branchesResult]) {
    if (result.kind === "failure") {
      return renderPageFailure({ title: "新建合并请求", path: basePath, error: result.error });
    }
  }
  if (overviewResult.kind !== "ok" || branchesResult.kind !== "ok") {
    throw new Error("新建合并请求页读取结果异常");
  }
  const project = overviewResult.data;
  // 候选只取服务端返回 writable = true 的分支，不在前端推断分支归属（03 §5.4）。
  const writableBranches = branchesResult.data.items.filter((branch) => branch.writable);
  return (
    <PageShell title="新建合并请求" description="将分支改动提交给审稿人评审，通过后由主编合入主干">
      <ProjectTabs slug={slug} active="merge-requests" roles={project.viewer_roles} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card title="来源分支">
          <NewMrForm slug={slug} branches={writableBranches} readOnly={project.read_only} />
        </Card>
        <aside className="space-y-4">
          <NewMergeRequestGuide slug={slug} />
        </aside>
      </div>
    </PageShell>
  );
}
