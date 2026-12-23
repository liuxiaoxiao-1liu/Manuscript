import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { shouldNotFound, shouldRedirectToLogin } from "../../../../features/http/classify";
import { readResource } from "../../../../features/http/read";
import { FailureBlock, PageShell } from "../../../../features/ui/blocks";
import { buildListQuery } from "../../../../shared/api/client";
import type { BranchListResult, ProjectOverview } from "../../../../shared/api/types";
import { Card } from "../../../../shared/ui/card";
import { buildLoginHref } from "../../../_lib/page-auth";
import { NewMrForm } from "./new-mr-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "新建合并请求",
};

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
      if (shouldRedirectToLogin(result.error.code)) {
        redirect(buildLoginHref(basePath));
      }
      if (shouldNotFound(result.error.code)) notFound();
      return (
        <PageShell title="新建合并请求">
          <FailureBlock error={result.error} />
        </PageShell>
      );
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
      <Card title="来源分支">
        <NewMrForm slug={slug} branches={writableBranches} readOnly={project.read_only} />
      </Card>
      <Card title="合并流程">
        <ol className="list-decimal space-y-xs pl-lg text-body-sm text-on-surface-variant">
          <li>提交合并请求（当前）</li>
          <li>同行评审</li>
          <li>主编合入主干</li>
        </ol>
      </Card>
      <Card title="规则提示">
        <ul className="list-disc space-y-xs pl-lg text-body-sm text-on-surface-variant">
          <li>主干仅能通过合并请求写入，任何角色不可直接编辑主干。</li>
          <li>作者可撤回自己发起的合并请求。</li>
          <li>提交后将生成第 1 轮评审。</li>
          <li>指派审稿人由主编在合并请求详情中执行。</li>
        </ul>
        <p className="mt-sm">
          <Link
            href={`/projects/${encodeURIComponent(slug)}/merge-requests`}
            className="text-body-md text-primary underline-offset-4 hover:underline"
          >
            返回合并请求列表
          </Link>
        </p>
      </Card>
    </PageShell>
  );
}
