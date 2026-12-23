import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { ROLE } from "../../../features/contracts/values";
import { shouldNotFound, shouldRedirectToLogin } from "../../../features/http/classify";
import { readResource } from "../../../features/http/read";
import { nextPageHref, readQueryValue } from "../../../features/lists/page-link";
import { viewerRelationLabel } from "../../../features/mr/relation";
import { Chip, EmptyBlock, FailureBlock, PageShell } from "../../../features/ui/blocks";
import { buildLoginHref, buildQueryString } from "../../_lib/page-auth";
import { buildListQuery } from "../../../shared/api/client";
import type {
  ListEnvelope,
  MergeRequestListItem,
  ProjectOverview,
} from "../../../shared/api/types";
import { formatUtcDateTime } from "../../../shared/format/date";
import { mrStatusLabel } from "../../../shared/mr/labels";
import { Card } from "../../../shared/ui/card";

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

function MergeRequestRow({
  slug,
  mr,
}: {
  readonly slug: string;
  readonly mr: MergeRequestListItem;
}) {
  const href = `/projects/${encodeURIComponent(slug)}/mrs/${encodeURIComponent(mr.mr_id)}`;
  return (
    <Card>
      <Link href={href} className="block space-y-sm underline-offset-4 hover:underline">
        <div className="flex flex-wrap items-center gap-sm">
          {/* 状态文案按 mrStatusLabel 取 04 §3.1 身份专属措辞，判断条件只用枚举值（03 §10）。 */}
          <Chip>
            {mrStatusLabel(mr.status, mr.viewer_relation, {
              roundNumber: mr.round_number,
              ...(mr.close_reason === null ? {} : { closeReason: mr.close_reason }),
            })}
          </Chip>
          <Chip>第 {mr.round_number} 轮</Chip>
          <Chip>身份：{viewerRelationLabel(mr.viewer_relation)}</Chip>
          {mr.self_review ? <Chip tone="secondary">自审</Chip> : null}
          <span className="font-mono text-code-sm text-on-surface-variant">{mr.mr_id}</span>
        </div>
        <p className="text-body-sm text-on-surface-variant">
          更新于 {formatUtcDateTime(mr.updated_at)} UTC
        </p>
      </Link>
    </Card>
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
    // 401 先于 404 判断：项目内资源才用 404 表达不可见（01-common §8）。
    if (shouldRedirectToLogin(failure.error.code)) {
      redirect(buildLoginHref(basePath, query));
    }
    if (shouldNotFound(failure.error.code)) notFound();
    return (
      <PageShell title="合并请求">
        <FailureBlock error={failure.error} />
      </PageShell>
    );
  }

  if (result.kind !== "ok" || overviewResult.kind !== "ok") {
    throw new Error("合并请求列表读取结果异常");
  }

  const canCreateMr =
    overviewResult.data.viewer_roles.includes(ROLE.OWNER) ||
    overviewResult.data.viewer_roles.includes(ROLE.AUTHOR);
  const nextHref = nextPageHref(basePath, result.data);

  return (
    <PageShell title="合并请求" description="你可访问的合并请求">
      <div className="flex flex-wrap items-center gap-sm">
        {/* total 直接展示，不前端重算（03-frontend §5）。 */}
        <p className="text-body-sm text-on-surface-variant">共 {result.data.total} 个合并请求</p>
        {canCreateMr ? (
          <Link
            href={`/projects/${encodeURIComponent(slug)}/merge-requests/new`}
            className="ml-auto text-body-md text-primary underline-offset-4 hover:underline"
          >
            新建合并请求
          </Link>
        ) : null}
      </div>
      {result.data.items.length === 0 ? (
        <EmptyBlock message="暂无合并请求" />
      ) : (
        <ul className="space-y-sm">
          {result.data.items.map((mr) => (
            <li key={mr.mr_id}>
              <MergeRequestRow slug={slug} mr={mr} />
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
