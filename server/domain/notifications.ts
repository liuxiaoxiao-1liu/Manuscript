/**
 * 通知收件人与投递计划：17 个事件的收件人、permanent 集合。
 *
 * 规则来源：01 §4（17 个 event_type 与 permanent 集合）、02 §6（收件人表）。
 * 失效谓词与可见性见 notification-inbox.ts。
 */
import type { EventType } from "@contracts/enums";

import { Event, Role, effectiveRoles } from "./types";
import type { Actor, MrSnapshot, ProjectMember, ProjectSnapshot } from "./types";

export interface NotificationRecord {
  readonly id: string;
  readonly userId: string;
  /** null 表示账号级通知（02 §6「当事人账号级 1 条」）。 */
  readonly projectId: string | null;
  readonly eventType: EventType;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly occurredAt: string;
  readonly read: boolean;
  readonly permanent: boolean;
}

export type NotificationAudience = "project" | "account";

export interface NotificationPlan {
  readonly eventType: EventType;
  readonly audience: NotificationAudience;
  /** 去重后按 userId 升序，便于断言与日志比对。 */
  readonly recipientIds: readonly string[];
  readonly permanent: boolean;
  readonly aggregate: boolean;
}

export type RecipientSelector =
  | { readonly kind: "project_owners" }
  | { readonly kind: "mr_author" }
  | { readonly kind: "mr_assignee" }
  | { readonly kind: "mr_collaborators" }
  | { readonly kind: "all_active_members" }
  | { readonly kind: "context_user"; readonly key: ContextUserKey };

export type ContextUserKey =
  | "assignee"
  | "previousAssignee"
  | "collaborator"
  | "invitee"
  | "removedUser"
  | "previousOwner"
  | "nextOwner";

export interface RecipientRule {
  readonly selector: RecipientSelector;
  readonly audience: NotificationAudience;
  readonly aggregate?: boolean;
}

export interface NotificationSpec {
  readonly rules: readonly RecipientRule[];
  readonly permanent: boolean;
}

export interface NotificationContext {
  readonly project: ProjectSnapshot;
  readonly mr: MrSnapshot | null;
  readonly actor: Actor;
  readonly inviteeId?: string | null;
  readonly collaboratorId?: string | null;
  readonly removedUserId?: string | null;
  readonly previousAssigneeId?: string | null;
  readonly previousOwnerId?: string | null;
  readonly nextOwnerId?: string | null;
  /** 02 §3 T16a：通知主编但排除操作者本人。 */
  readonly excludeUserIds?: readonly string[];
}

const ownersOf = (project: ProjectSnapshot): readonly string[] =>
  project.members
    .filter((member) => effectiveRoles(project, member.userId).includes(Role.Owner))
    .map((member) => member.userId);

const memberIds = (project: ProjectSnapshot): readonly string[] =>
  project.members.map((member: ProjectMember) => member.userId);

const contextUser = (key: ContextUserKey, ctx: NotificationContext): readonly string[] => {
  switch (key) {
    case "assignee":
      return ctx.mr?.assigneeId ? [ctx.mr.assigneeId] : [];
    case "previousAssignee":
      return ctx.previousAssigneeId ? [ctx.previousAssigneeId] : [];
    case "collaborator":
      return ctx.collaboratorId ? [ctx.collaboratorId] : [];
    case "invitee":
      return ctx.inviteeId ? [ctx.inviteeId] : [];
    case "removedUser":
      return ctx.removedUserId ? [ctx.removedUserId] : [];
    case "previousOwner":
      return ctx.previousOwnerId ? [ctx.previousOwnerId] : [];
    case "nextOwner":
      return ctx.nextOwnerId ? [ctx.nextOwnerId] : [];
  }
};

const resolveSelector = (
  selector: RecipientSelector,
  ctx: NotificationContext,
): readonly string[] => {
  switch (selector.kind) {
    case "project_owners":
      return ownersOf(ctx.project);
    case "mr_author":
      return ctx.mr ? [ctx.mr.authorId] : [];
    case "mr_assignee":
      return ctx.mr?.assigneeId ? [ctx.mr.assigneeId] : [];
    case "mr_collaborators":
      return ctx.mr ? ctx.mr.collaboratorIds : [];
    case "all_active_members":
      return memberIds(ctx.project);
    case "context_user":
      return contextUser(selector.key, ctx);
  }
};

const projectRule = (selector: RecipientSelector): RecipientRule => ({
  selector,
  audience: "project",
});

const accountRule = (selector: RecipientSelector, aggregate = false): RecipientRule => ({
  selector,
  audience: "account",
  aggregate,
});

const aggregateRule = (selector: RecipientSelector): RecipientRule => ({
  selector,
  audience: "project",
  aggregate: true,
});

/** 02 §6 全表的代码化，键必须覆盖 17 个 event_type（编译期由 Record 保证）。 */
export const NOTIFICATION_SPECS: Readonly<Record<EventType, NotificationSpec>> = {
  [Event.MrCreated]: { rules: [projectRule({ kind: "project_owners" })], permanent: false },
  [Event.ReviewerAssigned]: { rules: [projectRule({ kind: "mr_assignee" })], permanent: false },
  [Event.AssignmentRejected]: {
    rules: [projectRule({ kind: "project_owners" })],
    permanent: false,
  },
  [Event.ChangesRequested]: { rules: [projectRule({ kind: "mr_author" })], permanent: false },
  [Event.Resubmitted]: { rules: [projectRule({ kind: "mr_assignee" })], permanent: false },
  [Event.Approved]: { rules: [projectRule({ kind: "project_owners" })], permanent: false },
  [Event.ConflictDetected]: {
    rules: [projectRule({ kind: "project_owners" }), projectRule({ kind: "mr_author" })],
    permanent: false,
  },
  [Event.Merged]: {
    rules: [projectRule({ kind: "mr_author" }), projectRule({ kind: "mr_assignee" })],
    permanent: true,
  },
  [Event.ClosedByOwner]: {
    rules: [projectRule({ kind: "mr_author" }), projectRule({ kind: "mr_assignee" })],
    permanent: true,
  },
  [Event.WithdrawnByAuthor]: {
    rules: [projectRule({ kind: "project_owners" }), projectRule({ kind: "mr_assignee" })],
    permanent: true,
  },
  [Event.ClosedBySystem]: { rules: [aggregateRule({ kind: "project_owners" })], permanent: true },
  [Event.InvitationSent]: {
    rules: [projectRule({ kind: "context_user", key: "invitee" })],
    permanent: false,
  },
  [Event.InvitationAccepted]: {
    rules: [projectRule({ kind: "project_owners" })],
    permanent: true,
  },
  [Event.MemberRemoved]: {
    rules: [
      aggregateRule({ kind: "project_owners" }),
      accountRule({ kind: "context_user", key: "removedUser" }, true),
    ],
    permanent: true,
  },
  [Event.OwnershipTransferred]: {
    rules: [
      projectRule({ kind: "project_owners" }),
      projectRule({ kind: "context_user", key: "previousOwner" }),
      projectRule({ kind: "context_user", key: "nextOwner" }),
      projectRule({ kind: "all_active_members" }),
    ],
    permanent: true,
  },
  [Event.CollaboratorAdded]: {
    rules: [projectRule({ kind: "context_user", key: "collaborator" })],
    permanent: false,
  },
  [Event.CollaboratorRemoved]: {
    rules: [projectRule({ kind: "context_user", key: "collaborator" })],
    permanent: false,
  },
};

/** 01 §4：`permanent = true` 的七个事件不参与失效重算。 */
export const PERMANENT_EVENTS: readonly EventType[] = Object.entries(NOTIFICATION_SPECS)
  .filter(([, spec]) => spec.permanent)
  .map(([eventType]) => eventType as EventType);

export const isPermanentEvent = (eventType: EventType): boolean =>
  NOTIFICATION_SPECS[eventType].permanent;

/**
 * 生成通知计划。同一事件可能同时产生项目级与账号级计划（02 §6 `member_removed`），
 * 因此返回数组；收件人按 userId 升序去重，空收件人的计划直接丢弃（避免空投递）。
 */
export const buildNotificationPlans = (
  eventType: EventType,
  ctx: NotificationContext,
): readonly NotificationPlan[] => {
  const spec = NOTIFICATION_SPECS[eventType];
  const excluded = new Set(ctx.excludeUserIds ?? []);
  const grouped = new Map<NotificationAudience, { ids: Set<string>; aggregate: boolean }>();

  for (const rule of spec.rules) {
    const bucket = grouped.get(rule.audience) ?? { ids: new Set<string>(), aggregate: false };
    for (const userId of resolveSelector(rule.selector, ctx)) {
      if (!excluded.has(userId)) {
        bucket.ids.add(userId);
      }
    }
    bucket.aggregate = bucket.aggregate || rule.aggregate === true;
    grouped.set(rule.audience, bucket);
  }

  const plans: NotificationPlan[] = [];
  for (const [audience, bucket] of grouped) {
    const recipientIds = [...bucket.ids].sort();
    if (recipientIds.length === 0) {
      continue;
    }
    plans.push({
      eventType,
      audience,
      recipientIds,
      permanent: spec.permanent,
      aggregate: bucket.aggregate,
    });
  }
  return plans;
};
