/**
 * 通知与 outbox 的批量组装：收件人与 permanent 全部来自领域层的 NotificationPlan（02 §6）。
 *
 * 载荷只允许事件类型与不透明 ID，禁含标题 / 正文 / 成员姓名 / 项目名 / 分支名（02 §6）。
 */
import type { NotificationPlan } from "@server/domain";
import type {
  NotificationInsert,
  OutboxOp,
  PublishNotificationBatchInput,
  Transaction,
} from "@server/repositories";

import type { NotificationPublisher } from "./types";

const RESOURCE_TYPE = "merge_request";

export interface NotificationBatchContext {
  readonly projectId: string;
  readonly mrId: string;
  readonly actorId: string | null;
  readonly now: Date;
  readonly opIdBase: string;
  readonly targetUserId?: string;
}

function buildOutboxPayload(
  plan: NotificationPlan,
  recipientId: string,
  context: NotificationBatchContext,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    event_type: plan.eventType,
    resource_type: RESOURCE_TYPE,
    resource_id: context.mrId,
    project_id: plan.audience === "account" ? null : context.projectId,
    mr_id: context.mrId,
    user_id: recipientId,
    occurred_at: context.now.toISOString(),
  };
  if (context.actorId !== null) {
    payload.actor_user_id = context.actorId;
  }
  if (context.targetUserId !== undefined) {
    payload.target_user_id = context.targetUserId;
  }
  return payload;
}

function buildNotificationInsert(
  plan: NotificationPlan,
  recipientId: string,
  context: NotificationBatchContext,
): NotificationInsert {
  return {
    userId: recipientId,
    projectId: plan.audience === "account" ? null : context.projectId,
    eventType: plan.eventType,
    resourceType: RESOURCE_TYPE,
    resourceId: context.mrId,
    permanent: plan.permanent,
    occurredAt: context.now,
  };
}

export function buildNotificationBatch(
  plans: readonly NotificationPlan[],
  context: NotificationBatchContext,
): PublishNotificationBatchInput {
  const notifications: NotificationInsert[] = [];
  const outbox: OutboxOp[] = [];
  let index = 0;

  for (const plan of plans) {
    for (const recipientId of plan.recipientIds) {
      notifications.push(buildNotificationInsert(plan, recipientId, context));
      // 同一调用方幂等键重放时 op_id 不变，由唯一索引只保留一行（02 §6 幂等作用域）。
      outbox.push({
        opId: `${context.opIdBase}:${index}:${plan.eventType}:${recipientId}`,
        payload: buildOutboxPayload(plan, recipientId, context),
      });
      index += 1;
    }
  }

  return { notifications, outbox };
}

export async function publishIfAny(
  transaction: Transaction,
  publisher: NotificationPublisher,
  batch: PublishNotificationBatchInput,
): Promise<void> {
  if (batch.notifications.length > 0) {
    await publisher(transaction, batch);
  }
}
