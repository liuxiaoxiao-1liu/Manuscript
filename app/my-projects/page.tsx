import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { shouldNotFound, shouldRedirectToLogin } from "../features/http/classify";
import { readResource } from "../features/http/read";
import { nextPageHref, readQueryValue } from "../features/lists/page-link";
import { buildLoginHref, buildQueryString } from "../projects/_lib/page-auth";
import { Chip, EmptyBlock, FailureBlock, PageShell, RoleChip } from "../features/ui/blocks";
import { buildListQuery } from "../shared/api/client";
import type { ListEnvelope, MyProject } from "../shared/api/types";
import { Card } from "../shared/ui/card";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "我的项目",
};

interface SearchParams {
  cursor?: string | string[];
  snapshot_token?: string | string[];
}

const readPaging = async (searchParams: Promise<SearchParams>) => {
  const params = await searchParams;
  return {
    cursor: readQueryValue(params.cursor),
    snapshotToken: readQueryValue(params.snapshot_token),
  };
};

function ProjectCard({ project }: { project: MyProject }) {
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-md">
        <div className="space-y-sm">
          <Link
            href={`/projects/${encodeURIComponent(project.slug)}`}
            className="font-serif text-headline-sm text-primary underline-offset-4 hover:underline"
          >
            {project.name}
          </Link>
          <div className="flex flex-wrap gap-sm">
            {project.roles.map((role) => (
              <RoleChip key={role} role={role} />
            ))}
            {/* 归档项目在「我的项目」里显示为只读条目（01-common §5.1）。 */}
            {project.archived ? <Chip>已归档·只读</Chip> : null}
          </div>
        </div>
        <Link
          href={`/projects/${encodeURIComponent(project.slug)}`}
          className="text-body-md text-primary underline-offset-4 hover:underline"
        >
          打开
        </Link>
      </div>
    </Card>
  );
}

function MyProjectsContent({
  data,
  nextHref,
}: {
  readonly data: ListEnvelope<MyProject>;
  readonly nextHref: string | null;
}) {
  return (
    <PageShell title="我的项目" description="你参与的全部项目与各自角色">
      <div className="flex flex-wrap gap-md">
        <Link
          href="/projects/new"
          className="text-body-md text-primary underline-offset-4 hover:underline"
        >
          创建项目
        </Link>
        <Link
          href="/invitations"
          className="text-body-md text-primary underline-offset-4 hover:underline"
        >
          收到的邀请
        </Link>
      </div>
      {/* total 直接展示，不前端重算（03-frontend §5）。 */}
      <p className="text-body-sm text-on-surface-variant">共 {data.total} 个项目</p>
      {data.items.length === 0 ? (
        <EmptyBlock message="你还没有参与任何项目" />
      ) : (
        <ul className="space-y-sm">
          {data.items.map((project) => (
            <li key={project.project_id}>
              <ProjectCard project={project} />
            </li>
          ))}
        </ul>
      )}
      {nextHref === null ? null : (
        <Link
          href={nextHref}
          className="inline-block text-body-md text-primary underline-offset-4 hover:underline"
        >
          下一页
        </Link>
      )}
    </PageShell>
  );
}

export default async function MyProjectsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const { cursor, snapshotToken } = await readPaging(searchParams);
  const query = buildQueryString({ cursor, snapshot_token: snapshotToken });
  const result = await readResource<ListEnvelope<MyProject>>(
    buildListQuery("/api/my-projects", { cursor, snapshotToken }),
  );
  if (result.kind === "failure") {
    // 401 先于 404 判断：项目内资源才用 404 表达不可见（01-common §8）。
    if (shouldRedirectToLogin(result.error.code)) {
      redirect(buildLoginHref("/my-projects", query));
    }
    if (shouldNotFound(result.error.code)) notFound();
    return (
      <PageShell title="我的项目">
        <FailureBlock error={result.error} />
      </PageShell>
    );
  }
  return (
    <MyProjectsContent data={result.data} nextHref={nextPageHref("/my-projects", result.data)} />
  );
}
