import type { Metadata } from "next";
import Link from "next/link";

import { ROLE } from "../../../features/contracts/values";
import { readResource } from "../../../features/http/read";
import { nextPageHref, readQueryValue } from "../../../features/lists/page-link";
import { Chip, PageShell } from "../../../features/ui/blocks";
import { buildQueryString } from "../../_lib/page-auth";
import { renderPageFailure } from "../../_lib/page-failure";
import { buildListQuery } from "../../../shared/api/client";
import type {
  ListEnvelope,
  MergeRequestListItem,
  ProjectOverview,
} from "../../../shared/api/types";
import { Button } from "../../../shared/ui/button";
import { ProjectTabs } from "../../../shared/ui/project-tabs";
import { MergeRequestList } from "./mr-list";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "合并请求",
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

function MergeRequestsContent({
  slug,
  items,
  total,
  canCreateMr,
  nextHref,
  roles,
}: {
  readonly slug: string;
  readonly items: readonly MergeRequestListItem[];
  readonly total: number;
  readonly canCreateMr: boolean;
  readonly nextHref: string | null;
  readonly roles: readonly ProjectOverview["viewer_roles"][number][];
}) {
  return (
    <PageShell
      title="合并请求"
      description="你可访问的合并请求"
      actions={
        canCreateMr ? (
          <Link href={`/projects/${encodeURIComponent(slug)}/merge-requests/new`}>
            <Button variant="primary" size="sm">
              新建合并请求
            </Button>
          </Link>
        ) : (
          <Chip>当前角色不可发起合并请求</Chip>
        )
      }
    >
      <ProjectTabs slug={slug} active="merge-requests" roles={roles} />
      {/* total 直接展示，不前端重算（03-frontend §5）。 */}
      <p className="text-body-sm text-on-surface-variant">共 {total} 个合并请求</p>
      <MergeRequestList slug={slug} items={items} />
      {nextHref === null ? null : (
        <Link href={nextHref} className="inline-block link-accent text-body-md">
          下一页
        </Link>
      )}
    </PageShell>
  );
}

export default async function MergeRequestsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { slug } = await params;
  const { cursor, snapshotToken } = await readPaging(searchParams);
  const basePath = `/projects/${encodeURIComponent(slug)}/merge-requests`;
  const query = buildQueryString({ cursor, snapshot_token: snapshotToken });
  const [result, overviewResult] = await Promise.all([
    readResource<ListEnvelope<MergeRequestListItem>>(
      buildListQuery(`/api/projects/${encodeURIComponent(slug)}/merge-requests`, {
        cursor,
        snapshotToken,
      }),
    ),
    readResource<ProjectOverview>(`/api/projects/${encodeURIComponent(slug)}`),
  ]);
  for (const failure of [result, overviewResult]) {
    if (failure.kind !== "failure") continue;
    return renderPageFailure({ title: "合并请求", path: basePath, query, error: failure.error });
  }
  if (result.kind !== "ok" || overviewResult.kind !== "ok") {
    throw new Error("合并请求列表读取结果异常");
  }
  const roles = overviewResult.data.viewer_roles;
  const canCreateMr = roles.includes(ROLE.OWNER) || roles.includes(ROLE.AUTHOR);
  return (
    <MergeRequestsContent
      slug={slug}
      items={result.data.items}
      total={result.data.total}
      canCreateMr={canCreateMr}
      nextHref={nextPageHref(basePath, result.data)}
      roles={roles}
    />
  );
}
