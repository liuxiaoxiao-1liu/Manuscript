import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { ROLE } from "../../../features/contracts/values";
import { shouldNotFound, shouldRedirectToLogin } from "../../../features/http/classify";
import { readResource } from "../../../features/http/read";
import { nextPageHref, readQueryValue } from "../../../features/lists/page-link";
import { Chip, FailureBlock, PageShell } from "../../../features/ui/blocks";
import { buildListQuery } from "../../../shared/api/client";
import type { BranchListResult, ProjectOverview } from "../../../shared/api/types";
import { Card } from "../../../shared/ui/card";
import { buildLoginHref, buildQueryString } from "../../_lib/page-auth";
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
  const [listResult, overviewResult] = await Promise.all([
    readResource<BranchListResult>(
      buildListQuery(`/api/projects/${encodeURIComponent(slug)}/branches`, {
        cursor,
        snapshotToken,
      }),
    ),
    readResource<ProjectOverview>(`/api/projects/${encodeURIComponent(slug)}`),
  ]);

  if (listResult.kind === "failure") {
    if (shouldRedirectToLogin(listResult.error.code)) {
      redirect(buildLoginHref(basePath, query));
    }
    if (shouldNotFound(listResult.error.code)) notFound();
    return (
      <PageShell title="分支">
        <FailureBlock error={listResult.error} />
      </PageShell>
    );
  }
  if (overviewResult.kind === "failure") {
    if (shouldRedirectToLogin(overviewResult.error.code)) {
      redirect(buildLoginHref(basePath, query));
    }
    if (shouldNotFound(overviewResult.error.code)) notFound();
    return (
      <PageShell title="分支">
        <FailureBlock error={overviewResult.error} />
      </PageShell>
    );
  }

  const project = overviewResult.data;
  const canCreateBranch =
    project.viewer_roles.includes(ROLE.OWNER) || project.viewer_roles.includes(ROLE.AUTHOR);
  const nextHref = nextPageHref(basePath, listResult.data);

  return (
    <PageShell title="分支" description="创建者可查看的分支">
      <div className="flex flex-wrap items-center gap-sm">
        <p className="text-body-sm text-on-surface-variant">共 {listResult.data.total} 个分支</p>
        {project.archived ? <Chip tone="secondary">该项目已归档，仅可查看</Chip> : null}
        <span className="ml-auto">
          {canCreateBranch ? (
            <Link
              href={`/projects/${encodeURIComponent(slug)}`}
              className="text-body-md text-primary underline-offset-4 hover:underline"
            >
              创建分支
            </Link>
          ) : null}
        </span>
      </div>
      <Card>
        <BranchList slug={slug} items={listResult.data.items} />
      </Card>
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
