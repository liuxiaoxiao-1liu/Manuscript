import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ROLE } from "../../features/contracts/values";
import { shouldNotFound, shouldRedirectToLogin } from "../../features/http/classify";
import { readResource } from "../../features/http/read";
import { ProjectSearch } from "../../features/search/project-search";
import { Chip, FailureBlock, PageShell, RoleChip } from "../../features/ui/blocks";
import type { ProjectOverview } from "../../shared/api/types";
import { Card } from "../../shared/ui/card";
import { buildLoginHref } from "../_lib/page-auth";
import { NewBranchForm } from "./branches/new-branch-form";
import { LeaveProjectButton } from "./leave-project-button";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "项目概览",
};

export default async function ProjectOverviewPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const result = await readResource<ProjectOverview>(`/api/projects/${encodeURIComponent(slug)}`);

  if (result.kind === "failure") {
    // 401 先于 404 判断：项目内资源才用 404 表达不可见（01-common §8）。
    if (shouldRedirectToLogin(result.error.code)) {
      redirect(buildLoginHref(`/projects/${encodeURIComponent(slug)}`));
    }
    if (shouldNotFound(result.error.code)) notFound();
    return (
      <PageShell title="项目概览">
        <FailureBlock error={result.error} />
      </PageShell>
    );
  }

  const project = result.data;
  // 入口显隐只依据本次响应里服务端返回的角色，不在前端推断权限（03-frontend §2、§6）。
  const isOwner = project.viewer_roles.includes(ROLE.OWNER);
  const canCreateBranch =
    project.viewer_roles.includes(ROLE.OWNER) || project.viewer_roles.includes(ROLE.AUTHOR);
  const isMember = project.viewer_roles.length > 0;

  return (
    <PageShell title={project.name}>
      <div className="flex flex-wrap gap-sm">
        {project.viewer_roles.map((role) => (
          <RoleChip key={role} role={role} />
        ))}
        {project.archived ? <Chip tone="secondary">该项目已归档，仅可查看</Chip> : null}
      </div>
      {project.intro === null || project.intro.length === 0 ? null : (
        <p className="text-body-md text-on-surface-variant">{project.intro}</p>
      )}
      <Card title="项目内搜索">
        <ProjectSearch
          slug={slug}
          loginHref={buildLoginHref(`/projects/${encodeURIComponent(slug)}`)}
        />
      </Card>
      <Card title="入口">
        <ul className="space-y-sm">
          {isMember ? (
            <li>
              <Link
                href={`/projects/${encodeURIComponent(slug)}/merge-requests`}
                className="text-primary underline-offset-4 hover:underline"
              >
                合并请求
              </Link>
            </li>
          ) : null}
          {isMember ? (
            <li>
              <Link
                href={`/projects/${encodeURIComponent(slug)}/branches`}
                className="text-primary underline-offset-4 hover:underline"
              >
                分支
              </Link>
            </li>
          ) : null}
          {isOwner ? (
            <li>
              <Link
                href={`/projects/${encodeURIComponent(slug)}/members`}
                className="text-primary underline-offset-4 hover:underline"
              >
                成员列表
              </Link>
            </li>
          ) : null}
          {isOwner ? (
            <li>
              <Link
                href={`/projects/${encodeURIComponent(slug)}/settings`}
                className="text-primary underline-offset-4 hover:underline"
              >
                项目设置
              </Link>
            </li>
          ) : null}
          <li>
            <Link
              href={`/p/${encodeURIComponent(slug)}`}
              className="text-primary underline-offset-4 hover:underline"
            >
              公开页
            </Link>
          </li>
        </ul>
      </Card>
      {canCreateBranch ? (
        <Card title="新建分支">
          <NewBranchForm slug={slug} readOnly={project.read_only} />
        </Card>
      ) : null}
      {isMember ? (
        <Card title="退出项目">
          <LeaveProjectButton
            slug={slug}
            currentPath={`/projects/${encodeURIComponent(slug)}`}
            readOnly={project.read_only}
          />
        </Card>
      ) : null}
    </PageShell>
  );
}
