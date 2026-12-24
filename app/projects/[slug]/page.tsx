import type { Metadata } from "next";
import Link from "next/link";

import { ROLE } from "../../features/contracts/values";
import { readResource } from "../../features/http/read";
import { ProjectSearch } from "../../features/search/project-search";
import { Chip, PageShell, RoleChip } from "../../features/ui/blocks";
import type { ProjectOverview } from "../../shared/api/types";
import { Card } from "../../shared/ui/card";
import { buildLoginHref } from "../_lib/page-auth";
import { renderPageFailure } from "../_lib/page-failure";
import { NewBranchForm } from "./branches/new-branch-form";
import { LeaveProjectButton } from "./leave-project-button";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "项目概览",
};

function ProjectEntryLinks({
  slug,
  isMember,
  isOwner,
}: {
  readonly slug: string;
  readonly isMember: boolean;
  readonly isOwner: boolean;
}) {
  const encoded = encodeURIComponent(slug);
  const links = [
    ...(isMember
      ? [
          { href: `/projects/${encoded}/merge-requests`, label: "合并请求" },
          { href: `/projects/${encoded}/branches`, label: "分支" },
        ]
      : []),
    ...(isOwner
      ? [
          { href: `/projects/${encoded}/members`, label: "成员列表" },
          { href: `/projects/${encoded}/settings`, label: "项目设置" },
        ]
      : []),
    { href: `/p/${encoded}`, label: "公开页" },
  ];
  return (
    <Card title="入口">
      <ul className="space-y-sm">
        {links.map((link) => (
          <li key={link.href}>
            <Link href={link.href} className="text-primary underline-offset-4 hover:underline">
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default async function ProjectOverviewPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const basePath = `/projects/${encodeURIComponent(slug)}`;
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
        <ProjectSearch slug={slug} loginHref={buildLoginHref(basePath)} />
      </Card>
      <ProjectEntryLinks slug={slug} isMember={isMember} isOwner={isOwner} />
      {canCreateBranch ? (
        <Card title="新建分支">
          <NewBranchForm slug={slug} readOnly={project.read_only} />
        </Card>
      ) : null}
      {isMember ? (
        <Card title="退出项目">
          <LeaveProjectButton slug={slug} currentPath={basePath} readOnly={project.read_only} />
        </Card>
      ) : null}
    </PageShell>
  );
}
