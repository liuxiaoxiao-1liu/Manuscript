import { randomUUID } from "node:crypto";

import { and, count, desc, eq, lt, or } from "drizzle-orm";

import type { EventType } from "../../contracts/enums";
import { notifications } from "../../db/schema";
import type { Executor, Transaction } from "./db-types";
import type { OutboxOp } from "./outbox";
import { enqueueOutbox } from "./outbox";

const notificationColumns = {
  id: notifications.id,
  userId: notifications.userId,
  projectId: notifications.projectId,
  eventType: notifications.eventType,
  resourceType: notifications.resourceType,
  resourceId: notifications.resourceId,
  occurredAt: notifications.occurredAt,
  read: notifications.read,
  permanent: notifications.permanent,
} as const;

export type NotificationRow = Pick<
  typeof notifications.$inferSelect,
  keyof typeof notificationColumns
>;

export interface NotificationInsert {
  readonly userId: string;
  readonly projectId: string | null;
  readonly eventType: EventType;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly permanent: boolean;
  readonly id?: string;
  readonly occurredAt?: Date;
}

// 02 §6：载荷只允许事件类型与不透明 ID，因此这里只接受结构化字段，不接受自由文本。
export async function insertNotifications(
  transaction: Transaction,
  items: readonly NotificationInsert[],
): Promise<NotificationRow[]> {
  if (items.length === 0) {
    return [];
  }
  const values = items.map((item) => {
    const row: typeof notifications.$inferInsert = {
      id: item.id ?? randomUUID(),
      userId: item.userId,
      projectId: item.projectId,
      eventType: item.eventType,
      resourceType: item.resourceType,
      resourceId: item.resourceId,
      permanent: item.permanent,
    };
    if (item.occurredAt !== undefined) {
      row.occurredAt = item.occurredAt;
    }
    return row;
  });
  return transaction.insert(notifications).values(values).returning(notificationColumns);
}

export interface PublishNotificationBatchInput {
  readonly notifications: readonly NotificationInsert[];
  readonly outbox: readonly OutboxOp[];
}

export interface NotificationBatchResult {
  readonly notifications: number;
  readonly outboxInserted: number;
}

// 02 §6「写通知与改状态在同一事务」的唯一起点：两个写入共用调用方传入的同一个事务对象。
// 谁先写不影响原子性，但顺序固定为通知 → outbox，便于排查。
export async function publishNotificationBatch(
  transaction: Transaction,
  input: PublishNotificationBatchInput,
): Promise<NotificationBatchResult> {
  const insertedNotifications = await insertNotifications(transaction, input.notifications);
  const insertedOutbox = await enqueueOutbox(transaction, input.outbox);
  return {
    notifications: insertedNotifications.length,
    outboxInserted: insertedOutbox.length,
  };
}

export interface NotificationCursor {
  readonly occurredAt: Date;
  readonly id: string;
}

// 02 §10：通知列表按 (sort_key, id) 复合游标翻页；可见性重算在 service，仓储不做权限判断。
export async function listNotificationsForUser(
  executor: Executor,
  input: {
    readonly userId: string;
    readonly limit: number;
    readonly cursor?: NotificationCursor;
  },
): Promise<NotificationRow[]> {
  const cursorFilter =
    input.cursor === undefined
      ? undefined
      : or(
          lt(notifications.occurredAt, input.cursor.occurredAt),
          and(
            eq(notifications.occurredAt, input.cursor.occurredAt),
            lt(notifications.id, input.cursor.id),
          ),
        );
  return executor
    .select(notificationColumns)
    .from(notifications)
    .where(and(eq(notifications.userId, input.userId), cursorFilter))
    .orderBy(desc(notifications.occurredAt), desc(notifications.id))
    .limit(input.limit);
}

export async function countUnreadNotifications(
  executor: Executor,
  userId: string,
): Promise<number> {
  const rows = await executor
    .select({ total: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.read, false)));
  return rows[0]?.total ?? 0;
}

// 标记已读带 user_id 条件：避免凭 notification_id 就能改别人的通知（07 §7 对象级授权）。
export async function markNotificationRead(
  transaction: Transaction,
  input: { readonly notificationId: string; readonly userId: string },
): Promise<number> {
  const rows = await transaction
    .update(notifications)
    .set({ read: true })
    .where(and(eq(notifications.id, input.notificationId), eq(notifications.userId, input.userId)))
    .returning({ id: notifications.id });
  return rows.length;
}
