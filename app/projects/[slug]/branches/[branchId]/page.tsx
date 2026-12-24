import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { shouldNotFound, shouldRedirectToLogin } from "../../../../features/http/classify";
import { readResource } from "../../../../features/http/read";
import { Chip, FailureBlock, PageShell } from "../../../../features/ui/blocks";
import type { BranchDetail, ProjectOverview } from "../../../../shared/api/types";
import { Card } from "../../../../shared/ui/card";
import { ProjectTabs } from "../../../../shared/ui/project-tabs";
import { buildLoginHref } from "../../../_lib/page-auth";
import { CommitEditor } from "./commit-editor";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "分支",
};

function BranchInfoCard({ branch }: { readonly branch: BranchDetail }) {
  return (
    <Card title="分支信息">
      <dl className="space-y-3">
        <div>
          <dt className="text-body-sm text-on-surface-variant">分支名称</dt>
          <dd className="mt-1 font-mono text-code-sm text-on-surface">{branch.name}</dd>
        </div>
        <div>
          <dt className="text-body-sm text-on-surface-variant">所有者</dt>
          <dd className="mt-1 font-mono text-code-sm text-on-surface">{branch.owner_id}</dd>
        </div>
        <div>
          <dt className="text-body-sm text-on-surface-variant">状态</dt>
          <dd className="mt-1 flex flex-wrap items-center gap-2">
            {/* 只读标记只依据服务端字段 abandoned_mark，不按角色推断（01-common §5.2、03-frontend §13）。 */}
            {branch.abandoned_mark ? <Chip tone="secondary">作者已离开·只读</Chip> : null}
            {/* 可写性只依据服务端 writable 字段，不按角色推断（03-frontend §5.1）。 */}
            {branch.writable ? <Chip tone="moss">可编辑</Chip> : <Chip>只读</Chip>}
          </dd>
        </div>
      </dl>
    </Card>
  );
}

export default async function BranchPage({
  params,
}: {
  params: Promise<{ slug: string; branchId: string }>;
}) {
  const { slug, branchId } = await params;
  const path = `/projects/${encodeURIComponent(slug)}/branches/${encodeURIComponent(branchId)}`;
  const [result, overviewResult] = await Promise.all([
    readResource<BranchDetail>(
      `/api/projects/${encodeURIComponent(slug)}/branches/${encodeURIComponent(branchId)}`,
    ),
    readResource<ProjectOverview>(`/api/projects/${encodeURIComponent(slug)}`),
  ]);
  if (result.kind === "failure") {
    // 401 先于 404 判断：项目内资源才用 404 表达不可见（01-common §8）。
    if (shouldRedirectToLogin(result.error.code)) {
      redirect(buildLoginHref(path));
    }
    if (shouldNotFound(result.error.code)) notFound();
    return (
      <PageShell title="分支">
        <FailureBlock error={result.error} />
      </PageShell>
    );
  }
  const branch = result.data;
  const roles = overviewResult.kind === "ok" ? overviewResult.data.viewer_roles : undefined;
  return (
    <PageShell title="分支" description="分支写权限归分支所有者，主编对他人分支只读">
      {roles === undefined ? null : <ProjectTabs slug={slug} active="branches" roles={roles} />}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <Card title="内容">
          <CommitEditor
            // 服务端快照变化时通过 key 重新挂载编辑器，保证本地草稿与最新 props 同步。
            key={`${branch.writable ? "w" : "r"}:${JSON.stringify(branch.paragraphs)}`}
            slug={slug}
            branchId={branchId}
            initialParagraphs={branch.paragraphs}
            initialWritable={branch.writable}
          />
        </Card>
        <aside className="space-y-4">
          <BranchInfoCard branch={branch} />
          <Card title="评审提示">
            <ul className="space-y-2 text-body-sm text-on-surface-variant">
              <li>· 提交内容后可在「新建合并请求」中提交评审。</li>
              <li>· 合并前主干不会被修改，冲突时按段落逐条解决。</li>
              <li>· 删除的段落会保留为墓碑记录，不会真正丢失。</li>
            </ul>
          </Card>
        </aside>
      </div>
    </PageShell>
  );
}
