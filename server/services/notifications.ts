/**
 * 站内通知列表（01 §5.1、02 §6、02 §10「通知读取时重算权限」、03 §7）。
 *
 * - 权限不信任写入时快照：成员关系与事件失效都在读取时重算（实现见 `notification-page.ts`）；
 * - `unread_count` 与列表同源，取可见集合内未读的基数，不在本层或前端累加；
 * - 未登录属于入口层问题，按 02 §11 返 401 `unauthenticated`。
 */
import {
  ERROR_CODES,
  HttpBoundaryError,
  createCursorCodec,
  createListEnvelope,
} from "@server/http";
import type { CursorPayload } from "@server/http";

import { resolveExecutor, resolveNow, resolveSecret, type ReadServiceDeps } from "./deps";
import type { NotificationEntry, NotificationListResult } from "./dto";
import { requireStringSortKey, resolvePageQuery, type PageQuery } from "./list-query";
import {
  countVisibleNotifications,
  countVisibleUnreadNotifications,
  listVisibleNotificationPage,
} from "./notification-page";

/** 跨项目视图：scope 不绑定项目，因为通知列表天然跨项目；userId 仍绑定身份。 */
const NOTIFICATION_SCOPE = "notifications";

function toCursor(payload: CursorPayload): CursorPayload {
  return { sortKey: requireStringSortKey(payload), id: payload.id };
}

function toEntry(row: {
  readonly id: string;
  readonly eventType: NotificationEntry["event_type"];
  readonly resourceType: string;
  readonly resourceId: string;
  readonly projectId: string | null;
  readonly projectSlug: string | null;
  readonly occurredAt: Date;
  readonly read: boolean;
  readonly permanent: boolean;
}): NotificationEntry {
  return {
    notification_id: row.id,
    event_type: row.eventType,
    resource_type: row.resourceType,
    resource_id: row.resourceId,
    project_id: row.projectId,
    project_slug: row.projectSlug,
    occurred_at: row.occurredAt.toISOString(),
    read: row.read,
    permanent: row.permanent,
  };
}

export async function listNotifications(
  userId: string | null,
  query: PageQuery = {},
  deps: ReadServiceDeps = {},
): Promise<NotificationListResult> {
  if (userId === null) {
    throw new HttpBoundaryError(ERROR_CODES.unauthenticated, {
      cause: { reason: "cross-project-view" },
    });
  }

  const executor = resolveExecutor(deps);
  const now = resolveNow(deps);
  const secret = resolveSecret(deps);

  const page = resolvePageQuery(query, {
    scope: NOTIFICATION_SCOPE,
    userId,
    secret,
    now,
  });
  const cursor = page.cursor === null ? null : toCursor(page.cursor);

  const [result, total, unreadCount] = await Promise.all([
    listVisibleNotificationPage(executor, { userId, now, cursor, limit: page.pageSize }),
    countVisibleNotifications(executor, { userId, now }),
    countVisibleUnreadNotifications(executor, { userId, now }),
  ]);

  const items = result.rows.map(toEntry);
  const lastRow = result.rows.at(-1);
  const nextCursor =
    result.hasMore && lastRow !== undefined
      ? createCursorCodec(secret).encode({ sortKey: lastRow.sortKey, id: lastRow.id })
      : null;

  return {
    ...createListEnvelope({ items, total, nextCursor, snapshotToken: page.snapshotToken }),
    unread_count: unreadCount,
  };
}
