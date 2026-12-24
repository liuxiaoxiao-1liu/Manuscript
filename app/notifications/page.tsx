import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { shouldNotFound, shouldRedirectToLogin } from "../features/http/classify";
import { readResource } from "../features/http/read";
import { nextPageHref, readQueryValue } from "../features/lists/page-link";
import { buildLoginHref, buildQueryString } from "../projects/_lib/page-auth";
import { notificationTarget } from "../features/notifications/target";
import { Chip, EmptyBlock, FailureBlock, PageShell } from "../features/ui/blocks";
import { buildListQuery } from "../shared/api/client";
import type { NotificationItem, NotificationList } from "../shared/api/types";
import { Card } from "../shared/ui/card";
import { formatUtcDate } from "../shared/format/date";
import { eventTypeLabel } from "../shared/mr/labels";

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

function NotificationRow({ item }: { item: NotificationItem }) {
  const target = notificationTarget(item);
  // 只展示事件类型文案与时间，不展示标题、正文、成员姓名、项目名（03-frontend §7）。
  const summary = (
    <div className="flex flex-wrap items-center justify-between gap-sm">
      <span className="text-body-md text-on-surface">{eventTypeLabel(item.event_type)}</span>
      <span className="text-body-sm text-on-surface-variant">
        {formatUtcDate(item.occurred_at)}
      </span>
    </div>
  );

  return (
    <Card>
      {target === null ? (
        summary
      ) : (
        <Link href={target} className="block underline-offset-4 hover:underline">
          {summary}
        </Link>
      )}
      {item.read ? null : (
        <span className="mt-sm inline-block">
          <Chip tone="primary">未读</Chip>
        </span>
      )}
    </Card>
  );
}

function NotificationsContent({
  data,
  nextHref,
}: {
  readonly data: NotificationList;
  readonly nextHref: string | null;
}) {
  return (
    <PageShell title="站内通知" description="只展示事件类型与时间，不含标题、正文与成员信息">
      {/* 未读数取接口顶层字段，与列表同源，不本地累加（03-frontend §7）。 */}
      <p className="text-body-sm text-on-surface-variant">
        未读 {data.unread_count} 条 · 共 {data.total} 条
      </p>
      {data.items.length === 0 ? (
        <EmptyBlock message="暂无通知" />
      ) : (
        <ul className="space-y-sm">
          {data.items.map((item) => (
            <li key={item.notification_id}>
              <NotificationRow item={item} />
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
      <PageShell title="站内通知">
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
