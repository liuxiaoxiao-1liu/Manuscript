import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ROLE } from "../../../features/contracts/values";
import { readResource } from "../../../features/http/read";
import { PageShell } from "../../../features/ui/blocks";
import type { ProjectOverview } from "../../../shared/api/types";
import { Card } from "../../../shared/ui/card";
import { renderPageFailure } from "../../_lib/page-failure";
import { ProjectSettingsForm } from "./settings-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "项目设置",
};

function PublicPageCard({ publicPath }: { readonly publicPath: string }) {
  return (
    <Card title="公开页状态">
      <dl className="grid gap-sm text-body-sm sm:grid-cols-[8rem_1fr]">
        <dt className="text-on-surface-variant">状态</dt>
        <dd className="text-on-surface">已开启</dd>
        <dt className="text-on-surface-variant">公开地址</dt>
        <dd className="font-mono text-code-sm text-on-surface">{publicPath}</dd>
      </dl>
      <p className="mt-sm text-body-sm text-on-surface-variant">
        访问者无需登录，仅可阅读已合入主干内容；不展示分支、评论、历史入口与成员信息。
      </p>
      <p className="mt-sm">
        <Link
          href={publicPath}
          className="text-body-md text-primary underline-offset-4 hover:underline"
        >
          查看公开页
        </Link>
      </p>
    </Card>
  );
}

function SettingsTipsCard({ slug }: { readonly slug: string }) {
  return (
    <Card title="修改提示">
      <ul className="list-disc space-y-xs pl-lg text-body-sm text-on-surface-variant">
        <li>修改项目信息仅影响展示，不改变权限矩阵。</li>
        <li>
          成员管理与邀请不在本页，请前往
          <Link
            href={`/projects/${encodeURIComponent(slug)}/members`}
            className="mx-xs text-primary underline-offset-4 hover:underline"
          >
            成员页
          </Link>
          。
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
    <>
      <Card title="基本信息">
        <ProjectSettingsForm
          slug={slug}
          initialName={project.name}
          initialIntro={project.intro}
          readOnly={project.read_only}
        />
      </Card>
      <PublicPageCard publicPath={publicPath} />
      <SettingsTipsCard slug={slug} />
    </>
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
      <ProjectSettingsCards slug={slug} project={project} publicPath={publicPath} />
    </PageShell>
  );
}
