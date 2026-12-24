import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ROLE } from "../../../features/contracts/values";
import { readResource } from "../../../features/http/read";
import { Chip, PageShell } from "../../../features/ui/blocks";
import type { ProjectOverview } from "../../../shared/api/types";
import { Card } from "../../../shared/ui/card";
import { ProjectTabs } from "../../../shared/ui/project-tabs";
import { renderPageFailure } from "../../_lib/page-failure";
import { ProjectSettingsForm } from "./settings-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "项目设置",
};

function PublicPageCard({ publicPath }: { readonly publicPath: string }) {
  return (
    <Card title="公开页状态">
      <dl className="space-y-3 text-body-sm">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-on-surface-variant">状态</dt>
          <dd>
            <Chip tone="moss">已开启</Chip>
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-on-surface-variant">公开地址</dt>
          <dd className="truncate font-mono text-code-sm text-on-surface">{publicPath}</dd>
        </div>
      </dl>
      <p className="mt-3 text-body-sm leading-6 text-on-surface-variant">
        访问者无需登录，仅可阅读已合入主干内容；不展示分支、评论、历史入口与成员信息。
      </p>
      <p className="mt-3">
        <Link href={publicPath} className="link-accent text-body-sm">
          查看公开页 →
        </Link>
      </p>
    </Card>
  );
}

function SettingsTipsCard({ slug }: { readonly slug: string }) {
  return (
    <Card title="修改提示">
      <ul className="space-y-2">
        <li className="flex gap-2 text-body-sm text-on-surface-variant">
          <span aria-hidden="true" className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-outline" />
          修改项目信息仅影响展示，不改变权限矩阵。
        </li>
        <li className="flex gap-2 text-body-sm text-on-surface-variant">
          <span aria-hidden="true" className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-outline" />
          <span>
            成员管理与邀请不在本页，请前往
            <Link
              href={`/projects/${encodeURIComponent(slug)}/members`}
              className="mx-1 link-accent"
            >
              成员页
            </Link>
            。
          </span>
        </li>
        <li className="flex gap-2 text-body-sm text-on-surface-variant">
          <span aria-hidden="true" className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-outline" />
          项目 slug 创建后不可修改；项目归档后设置只读。
        </li>
      </ul>
    </Card>
  );
}

function ProjectSettingsCards({
  slug,
  project,
  publicPath,
}: {
  readonly slug: string;
  readonly project: ProjectOverview;
  readonly publicPath: string;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Card title="基本信息">
        <ProjectSettingsForm
          slug={slug}
          initialName={project.name}
          initialIntro={project.intro}
          readOnly={project.read_only}
        />
        <p className="mt-4 border-t border-line pt-3 text-[11px] leading-5 text-on-surface-subtle">
          所有更改将记录到主干历史；成员变更与权限交接不会在此页发生。
        </p>
      </Card>
      <aside className="space-y-4">
        <PublicPageCard publicPath={publicPath} />
        <SettingsTipsCard slug={slug} />
      </aside>
    </div>
  );
}

export default async function ProjectSettingsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const basePath = `/projects/${encodeURIComponent(slug)}/settings`;
  const result = await readResource<ProjectOverview>(`/api/projects/${encodeURIComponent(slug)}`);
  if (result.kind === "failure") {
    return renderPageFailure({ title: "项目设置", path: basePath, error: result.error });
  }
  const project = result.data;
  // 设置页仅主编可见：响应角色不含 OWNER 时落统一 404（03 §4.1）。
  if (!project.viewer_roles.includes(ROLE.OWNER)) notFound();
  const publicPath = `/p/${encodeURIComponent(slug)}`;
  return (
    <PageShell title="项目设置" description="仅主编可见">
      <ProjectTabs slug={slug} active="settings" roles={project.viewer_roles} />
      <ProjectSettingsCards slug={slug} project={project} publicPath={publicPath} />
    </PageShell>
  );
}
