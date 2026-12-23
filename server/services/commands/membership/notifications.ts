/**
 * 成员命令的通知落库物化。
 *
 * 规则来源：02 §6（收件人表与聚合语义）、02 §10（载荷只存事件类型与不透明 ID）。
 * 领域序列产出的是 NotificationPlan；这里把计划转成 notifications 行，
 * 聚合计划按「事件 + 受众」合并收件人，确保一次移除再审稿中主编只收一条聚合通知。
 */
import type { EventType } from "@contracts/enums";
import { Event } from "@server/domain";
import type { NotificationPlan } from "@server/domain";
import type { NotificationInsert, OutboxOp } from "@server/repositories";

const RESOURCE_MERGE_REQUEST = "merge_request";
const RESOURCE_PROJECT = "project";
const RESOURCE_INVITATION = "invitation";

export interface DecisionNotificationSource {
  readonly mrId: string;
  readonly plans: readonly NotificationPlan[];
}

export interface MaterializeInput {
  readonly projectId: string;
  readonly invitationId: string | null;
  readonly decisionSources: readonly DecisionNotificationSource[];
  readonly membershipPlans: readonly NotificationPlan[];
  readonly occurredAt: Date;
}

function audienceProjectId(projectId: string, plan: NotificationPlan): string | null {
  return plan.audience === "project" ? projectId : null;
}

function planToInserts(
  plan: NotificationPlan,
  input: {
    readonly projectId: string;
    readonly resourceType: string;
    readonly resourceId: string;
    readonly occurredAt: Date;
  },
): NotificationInsert[] {
  const projectId = audienceProjectId(input.projectId, plan);
  return plan.recipientIds.map((userId) => ({
    userId,
    projectId,
    eventType: plan.eventType,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    permanent: plan.permanent,
    occurredAt: input.occurredAt,
  }));
}

interface AggregateBucket {
  readonly plan: NotificationPlan;
  readonly recipients: Set<string>;
}

function collectDecisionInserts(
  sources: readonly DecisionNotificationSource[],
  projectId: string,
  occurredAt: Date,
): NotificationInsert[] {
  const inserts: NotificationInsert[] = [];
  const aggregates = new Map<string, AggregateBucket>();

  for (const source of sources) {
    for (const plan of source.plans) {
      if (plan.aggregate) {
        const key = `${plan.eventType}::${plan.audience}`;
        const bucket = aggregates.get(key);
        if (bucket === undefined) {
          aggregates.set(key, { plan, recipients: new Set(plan.recipientIds) });
        } else {
          plan.recipientIds.forEach((id) => bucket.recipients.add(id));
        }
        continue;
      }
      inserts.push(
        ...planToInserts(plan, {
          projectId,
          resourceType: RESOURCE_MERGE_REQUEST,
          resourceId: source.mrId,
          occurredAt,
        }),
      );
    }
  }

  for (const bucket of aggregates.values()) {
    inserts.push(
      ...planToInserts(
        { ...bucket.plan, recipientIds: [...bucket.recipients].sort() },
        {
          projectId,
          // 聚合的 closed_by_system 不绑定某一条 MR，按项目资源落行，载荷不含 MR 数量（02 §6）。
          resourceType: RESOURCE_PROJECT,
          resourceId: projectId,
          occurredAt,
        },
      ),
    );
  }
  return inserts;
}

function membershipResource(
  eventType: EventType,
  projectId: string,
  invitationId: string | null,
): { readonly resourceType: string; readonly resourceId: string } {
  if (eventType === Event.InvitationAccepted) {
    return {
      resourceType: RESOURCE_INVITATION,
      resourceId: invitationId ?? projectId,
    };
  }
  return { resourceType: RESOURCE_PROJECT, resourceId: projectId };
}

export function materializeResourcePlans(
  plans: readonly NotificationPlan[],
  input: {
    readonly projectId: string;
    readonly resourceType: string;
    readonly resourceId: string;
    readonly occurredAt: Date;
  },
): NotificationInsert[] {
  return plans.flatMap((plan) =>
    planToInserts(plan, {
      projectId: input.projectId,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      occurredAt: input.occurredAt,
    }),
  );
}

export function filterMembershipEventPlans(
  plans: readonly NotificationPlan[],
): readonly NotificationPlan[] {
  return plans.filter(
    (plan) => plan.eventType === Event.MemberRemoved || plan.eventType === Event.InvitationAccepted,
  );
}

export function materializeNotifications(input: MaterializeInput): NotificationInsert[] {
  const decisionInserts = collectDecisionInserts(
    input.decisionSources,
    input.projectId,
    input.occurredAt,
  );
  const membershipInserts = input.membershipPlans.flatMap((plan) => {
    const resource = membershipResource(plan.eventType, input.projectId, input.invitationId);
    return planToInserts(plan, {
      projectId: input.projectId,
      resourceType: resource.resourceType,
      resourceId: resource.resourceId,
      occurredAt: input.occurredAt,
    });
  });
  return [...decisionInserts, ...membershipInserts];
}

export interface CommandOutboxInput {
  readonly opId: string;
  readonly projectId: string;
  readonly actorUserId: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly eventType?: string;
  readonly userId?: string;
  readonly targetUserId?: string;
}

/** 02 §6：outbox 载荷只允许事件类型与不透明 ID，不写自由文本。 */
export function buildCommandOutbox(input: CommandOutboxInput): OutboxOp {
  const payload: Record<string, unknown> = {
    project_id: input.projectId,
    resource_type: input.resourceType,
    resource_id: input.resourceId,
    actor_user_id: input.actorUserId,
  };
  if (input.eventType !== undefined) {
    payload.event_type = input.eventType;
  }
  if (input.userId !== undefined) {
    payload.user_id = input.userId;
  }
  if (input.targetUserId !== undefined) {
    payload.target_user_id = input.targetUserId;
  }
  return { opId: input.opId, payload };
}

export function primaryEventType(inserts: readonly NotificationInsert[]): string | undefined {
  return inserts[0]?.eventType;
}
