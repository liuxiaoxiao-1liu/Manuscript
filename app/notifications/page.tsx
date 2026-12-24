import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { shouldNotFound, shouldRedirectToLogin } from "../features/http/classify";
import { readResource } from "../features/http/read";
import { nextPageHref, readQueryValue } from "../features/lists/page-link";
import { buildLoginHref, buildQueryString } from "../projects/_lib/page-auth";
import { Banner, FailureBlock, PageShell } from "../features/ui/blocks";
import { buildListQuery } from "../shared/api/client";
import type { NotificationList } from "../shared/api/types";
import { StatCard } from "../shared/ui/stat-card";
import { NotificationsList } from "./notifications-list";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "站内通知",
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

function NotificationsContent({
  data,
  nextHref,
}: {
  readonly data: NotificationList;
  readonly nextHref: string | null;
}) {
  return (
    <PageShell title="通知中心" description="只展示事件类型与时间，不含标题、正文与成员信息">
      <Banner tone="info">
        权限实时生效：成员关系或合并请求状态变化后，从通知进入时可能已不可访问，将统一落到「资源不存在」页。
      </Banner>
      {/* 未读数取接口顶层字段，与列表同源，不本地累加（03-frontend §7）。 */}
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="未读" value={data.unread_count} hint="接口顶层 unread_count" />
        <StatCard label="全部通知" value={data.total} hint="历史事件与未读合计" />
        <StatCard
          label="已读"
          value={Math.max(data.total - data.unread_count, 0)}
          hint="按接口字段差值展示"
        />
      </div>
      <NotificationsList items={data.items} unreadCount={data.unread_count} total={data.total} />
      {nextHref === null ? null : (
        <Link href={nextHref} className="inline-block link-accent text-body-md">
          下一页
        </Link>
      )}
    </PageShell>
  );
}

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const { cursor, snapshotToken } = await readPaging(searchParams);
  const query = buildQueryString({ cursor, snapshot_token: snapshotToken });
  const result = await readResource<NotificationList>(
    buildListQuery("/api/notifications", { cursor, snapshotToken }),
  );
  if (result.kind === "failure") {
    // 401 先于 404 判断：项目内资源才用 404 表达不可见（01-common §8）。
    if (shouldRedirectToLogin(result.error.code)) {
      redirect(buildLoginHref("/notifications", query));
    }
    if (shouldNotFound(result.error.code)) notFound();
    return (
      <PageShell title="通知中心">
        <FailureBlock error={result.error} />
      </PageShell>
    );
  }
  return (
    <NotificationsContent
      data={result.data}
      nextHref={nextPageHref("/notifications", result.data)}
    />
  );
}
