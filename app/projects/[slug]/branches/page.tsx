import type { Metadata } from "next";
import Link from "next/link";

import { ROLE } from "../../../features/contracts/values";
import { readResource } from "../../../features/http/read";
import { nextPageHref, readQueryValue } from "../../../features/lists/page-link";
import { Chip, PageShell } from "../../../features/ui/blocks";
import { buildListQuery } from "../../../shared/api/client";
import type { BranchListResult, ProjectOverview } from "../../../shared/api/types";
import { Button } from "../../../shared/ui/button";
import { ProjectTabs } from "../../../shared/ui/project-tabs";
import { buildQueryString } from "../../_lib/page-auth";
import { renderPageFailure } from "../../_lib/page-failure";
import { BranchList } from "./branch-list";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "分支",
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

function BranchesHeader({
  slug,
  project,
  total,
  canCreateBranch,
}: {
  readonly slug: string;
  readonly project: ProjectOverview;
  readonly total: number;
  readonly canCreateBranch: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-body-sm text-on-surface-variant">共 {total} 个分支</p>
      {project.archived ? <Chip tone="secondary">该项目已归档，仅可查看</Chip> : null}
      <span className="ml-auto">
        {canCreateBranch ? (
          <Link href={`/projects/${encodeURIComponent(slug)}`}>
            <Button variant="primary" size="sm">
              创建分支
            </Button>
          </Link>
        ) : (
          <Chip>仅作者可创建</Chip>
        )}
      </span>
    </div>
  );
}

async function loadBranchesData(slug: string, cursor: string | null, snapshotToken: string | null) {
  return Promise.all([
    readResource<BranchListResult>(
      buildListQuery(`/api/projects/${encodeURIComponent(slug)}/branches`, {
        cursor,
        snapshotToken,
      }),
    ),
    readResource<ProjectOverview>(`/api/projects/${encodeURIComponent(slug)}`),
  ]);
}

export default async function BranchesPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { slug } = await params;
  const { cursor, snapshotToken } = await readPaging(searchParams);
  const basePath = `/projects/${encodeURIComponent(slug)}/branches`;
  const query = buildQueryString({ cursor, snapshot_token: snapshotToken });
  const [listResult, overviewResult] = await loadBranchesData(slug, cursor, snapshotToken);
  if (listResult.kind === "failure") {
    return renderPageFailure({ title: "分支", path: basePath, query, error: listResult.error });
  }
  if (overviewResult.kind === "failure") {
    return renderPageFailure({ title: "分支", path: basePath, query, error: overviewResult.error });
  }
  const project = overviewResult.data;
  const canCreateBranch =
    project.viewer_roles.includes(ROLE.OWNER) || project.viewer_roles.includes(ROLE.AUTHOR);
  const nextHref = nextPageHref(basePath, listResult.data);
  return (
    <PageShell title="分支" description="创建者可查看的分支">
      <ProjectTabs slug={slug} active="branches" roles={project.viewer_roles} />
      <BranchesHeader
        slug={slug}
        project={project}
        total={listResult.data.total}
        canCreateBranch={canCreateBranch}
      />
      <BranchList slug={slug} items={listResult.data.items} />
      <p className="text-[11px] leading-5 text-on-surface-subtle">
        说明：无写入权限的分支以只读形式展示；作者离开后其分支保留但不可再编辑。
      </p>
      {nextHref === null ? null : (
        <Link href={nextHref} className="inline-block link-accent text-body-md">
          下一页
        </Link>
      )}
    </PageShell>
  );
}
