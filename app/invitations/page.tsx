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
import { Button } from "../shared/ui/button";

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
    <div className="glass-card flex flex-col gap-4 rounded-2xl px-5 py-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-4">
        <span
          aria-hidden="true"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-outline-variant bg-white/[0.08] font-sans text-title-md font-semibold text-on-surface"
        >
          {view.projectName.slice(0, 1)}
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={view.projectHref}
              className="truncate font-sans text-title-md font-semibold text-on-surface hover:text-accent"
            >
              {view.projectName}
            </Link>
            <Chip tone="violet">{view.roleText}</Chip>
          </div>
          <p className="mt-1 truncate text-body-sm text-on-surface-subtle">
            项目标识：<span className="font-mono text-code-sm">{view.projectSlug}</span>
          </p>
          <p className="mt-0.5 text-body-sm text-on-surface-variant">
            过期时间（UTC）：{view.expiresAt}
          </p>
        </div>
      </div>
      <Link href={view.projectHref} className="shrink-0">
        <Button variant="secondary" size="sm">
          打开项目
        </Button>
      </Link>
    </div>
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone="amber">共 {result.data.total} 条待处理邀请</Chip>
        <span className="text-body-sm text-on-surface-subtle">
          兑换需通过收到的邀请链接完成，本页不展示邀请令牌
        </span>
      </div>
      {views.length === 0 ? (
        <EmptyBlock message="暂无收到的邀请" />
      ) : (
        <ul className="space-y-2.5">
          {views.map((view) => (
            <li key={view.invitationId}>
              <InvitationRow view={view} />
            </li>
          ))}
        </ul>
      )}
      {nextHref === null ? null : (
        <Link href={nextHref} className="inline-block link-accent text-body-md">
          下一页
        </Link>
      )}
    </div>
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
