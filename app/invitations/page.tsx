import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { shouldNotFound, shouldRedirectToLogin } from "../features/http/classify";
import { readResource } from "../features/http/read";
import { nextPageHref, readQueryValue } from "../features/lists/page-link";
import { Chip, EmptyBlock, FailureBlock, PageShell } from "../features/ui/blocks";
import {
  toReceivedInvitationRowViews,
  type ReceivedInvitationRowView,
} from "../features/write/invitation-list";
import { buildLoginHref, buildQueryString } from "../projects/_lib/page-auth";
import { buildListQuery } from "../shared/api/client";
import type { ListEnvelope, ReceivedInvitation } from "../shared/api/types";
import { AsyncState } from "../shared/ui/async-state";
import { Card } from "../shared/ui/card";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "收到的邀请",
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

function InvitationRow({ view }: { readonly view: ReceivedInvitationRowView }) {
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-md">
        <div className="space-y-sm">
          <Link
            href={view.projectHref}
            className="font-serif text-headline-sm text-primary underline-offset-4 hover:underline"
          >
            {view.projectName}
          </Link>
          <p className="text-body-sm text-on-surface-variant">项目标识：{view.projectSlug}</p>
          <div className="flex flex-wrap items-center gap-sm">
            <Chip>{view.roleText}</Chip>
            <span className="text-body-sm text-on-surface-variant">
              过期时间（UTC）：{view.expiresAt}
            </span>
          </div>
        </div>
      </div>
    </Card>
  );
}

async function ReceivedInvitationsContent({
  searchParams,
}: {
  readonly searchParams: Promise<SearchParams>;
}) {
  const { cursor, snapshotToken } = await readPaging(searchParams);
  const query = buildQueryString({ cursor, snapshot_token: snapshotToken });
  const result = await readResource<ListEnvelope<ReceivedInvitation>>(
    buildListQuery("/api/invitations", { cursor, snapshotToken }),
  );

  if (result.kind === "failure") {
    // 401 先于 404 判断：跨项目视图的未登录属入口 401（01-common §8、02-backend §11）。
    if (shouldRedirectToLogin(result.error.code)) {
      redirect(buildLoginHref("/invitations", query));
    }
    if (shouldNotFound(result.error.code)) notFound();
    return <FailureBlock error={result.error} />;
  }

  // total 直接取接口字段展示，不前端重算（03-frontend §5）。
  const views = toReceivedInvitationRowViews(result.data.items);
  const nextHref = nextPageHref("/invitations", result.data);

  return (
    <>
      <p className="text-body-sm text-on-surface-variant">共 {result.data.total} 条待处理邀请</p>
      {views.length === 0 ? (
        <EmptyBlock message="暂无收到的邀请" />
      ) : (
        <ul className="space-y-sm">
          {views.map((view) => (
            <li key={view.invitationId}>
              <InvitationRow view={view} />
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
    </>
  );
}

export default function InvitationsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <PageShell
      title="收到的邀请"
      description="待你处理的项目邀请；兑换需通过收到的邀请链接完成，本页不展示邀请令牌"
    >
      <Suspense fallback={<AsyncState state="loading" />}>
        <ReceivedInvitationsContent searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}
