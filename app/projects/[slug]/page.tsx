import type { Metadata } from "next";
import Link from "next/link";

import { ROLE, roleLabel } from "../../features/contracts/values";
import { readResource } from "../../features/http/read";
import { ProjectSearch } from "../../features/search/project-search";
import { Banner, Chip, PageShell, RoleChip } from "../../features/ui/blocks";
import type { ProjectOverview } from "../../shared/api/types";
import { Button } from "../../shared/ui/button";
import { Card } from "../../shared/ui/card";
import { ProjectTabs } from "../../shared/ui/project-tabs";
import { StatCard } from "../../shared/ui/stat-card";
import { buildLoginHref } from "../_lib/page-auth";
import { renderPageFailure } from "../_lib/page-failure";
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
  const basePath = `/projects/${encodeURIComponent(slug)}`;
  const publicPath = `/p/${encodeURIComponent(slug)}`;
  const result = await readResource<ProjectOverview>(`/api/projects/${encodeURIComponent(slug)}`);
  if (result.kind === "failure") {
    return renderPageFailure({ title: "项目概览", path: basePath, error: result.error });
  }
  const project = result.data;
  // 入口显隐只依据本次响应里服务端返回的角色，不在前端推断权限（03-frontend §2、§6）。
  const isOwner = project.viewer_roles.includes(ROLE.OWNER);
  const canCreateBranch =
    project.viewer_roles.includes(ROLE.OWNER) || project.viewer_roles.includes(ROLE.AUTHOR);
  const isMember = project.viewer_roles.length > 0;

  return (
    <PageShell
      title={
        <span className="flex flex-wrap items-center gap-2.5">
          {project.name}
          {project.viewer_roles.map((role) => (
            <RoleChip key={role} role={role} />
          ))}
        </span>
      }
      description={project.intro ?? "该项目还没有填写简介"}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Link href={publicPath}>
            <Button variant="secondary" size="sm">
              公开页
            </Button>
          </Link>
          {isOwner ? (
            <Link href={`${basePath}/settings`}>
              <Button variant="secondary" size="sm">
                项目设置
              </Button>
            </Link>
          ) : null}
          {isOwner ? (
            <Link href={`${basePath}/members`}>
              <Button variant="primary" size="sm">
                邀请成员
              </Button>
            </Link>
          ) : null}
        </div>
      }
    >
      <ProjectTabs slug={slug} active="overview" roles={project.viewer_roles} />
      {project.archived ? (
        <Banner tone="warn">
          该项目已归档，仅可查看：任何写操作入口都会被禁用，服务端也会拒绝写入请求。
        </Banner>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="我的角色"
          value={
            project.viewer_roles.length === 0
              ? "访客"
              : project.viewer_roles.map((role) => roleLabel(role)).join(" / ")
          }
          hint={
            project.viewer_roles.length === 0 ? "未加入该项目" : "按服务端 viewer_roles 实时计算"
          }
        />
        <StatCard
          label="项目状态"
          value={project.archived ? "已归档" : "进行中"}
          hint={project.archived ? "只读，不可写入" : "可创建分支与合并请求"}
        />
        <StatCard
          label="写入权限"
          value={project.read_only ? "只读" : isMember ? "可写" : "不可写"}
          hint={isMember ? "成员可参与评审与评论" : "仅可查看概览"}
        />
        <StatCard label="公开页" value="只读" hint="只展示已合并进主干的内容" />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <Card title="项目内搜索">
            <ProjectSearch slug={slug} loginHref={buildLoginHref(basePath)} />
          </Card>
          {canCreateBranch ? (
            <Card title="新建分支">
              <NewBranchForm slug={slug} readOnly={project.read_only} />
            </Card>
          ) : isMember ? (
            <Banner tone="info">
              当前角色为审稿人或读者，不能创建分支；可查看已有分支与合并请求。
            </Banner>
          ) : null}
        </div>
        <aside className="space-y-4">
          <Card title="项目信息">
            <dl className="space-y-3 text-body-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-on-surface-variant">项目标识</dt>
                <dd className="font-mono text-code-sm text-on-surface-secondary">{project.slug}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-on-surface-variant">归档状态</dt>
                <dd>
                  {project.archived ? (
                    <Chip tone="secondary">已归档·只读</Chip>
                  ) : (
                    <Chip tone="moss">进行中</Chip>
                  )}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-on-surface-variant">公开页</dt>
                <dd>
                  <Link href={publicPath} className="link-accent">
                    查看公开页 →
                  </Link>
                </dd>
              </div>
            </dl>
          </Card>
          {isMember ? (
            <Card title="退出项目">
              <LeaveProjectButton slug={slug} currentPath={basePath} readOnly={project.read_only} />
            </Card>
          ) : null}
        </aside>
      </div>
    </PageShell>
  );
}
