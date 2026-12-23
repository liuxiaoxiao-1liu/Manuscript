/**
 * 通知的失效谓词、可见性、未读数与载荷禁字段校验。
 *
 * 规则来源：01 §4（permanent 集合）、01 §5.1 / §5.2（成员关系解除后整体隐藏且不恢复）、
 * 02 §6（事件级失效谓词、载荷禁含字段）、02 §10（读取时重算权限）。
 * 拆自 notifications.ts，仅为满足 AGENTS.md C-3 的文件长度约束。
 */
import type { EventType, TransitionId } from "@contracts/enums";

import { isPermanentEvent } from "./notifications";
import type { NotificationRecord } from "./notifications";
import { Event } from "./types";

export type InvalidationKind =
  | "mr_terminal"
  | "assignment_revoked"
  | "approval_voided"
  | "conflict_cleared"
  | "assignee_removed"
  | "invitation_settled"
  | "collaboration_removed";

export interface InvalidationTrigger {
  readonly kind: InvalidationKind;
  /** 仅 `approval_voided` 使用，02 §6 限定为 T9 / T16 / T18。 */
  readonly transition?: TransitionId;
}

interface InvalidationRule {
  readonly kind: InvalidationKind;
  readonly transitions?: readonly TransitionId[];
}

/** 02 §6「失效条件」列的代码化；永久事件不在表内出现，永不被失效。 */
const INVALIDATION_RULES: Readonly<Record<EventType, readonly InvalidationRule[]>> = {
  [Event.MrCreated]: [{ kind: "mr_terminal" }],
  [Event.ReviewerAssigned]: [{ kind: "assignment_revoked" }],
  [Event.AssignmentRejected]: [{ kind: "mr_terminal" }],
  [Event.ChangesRequested]: [{ kind: "mr_terminal" }],
  [Event.Resubmitted]: [{ kind: "assignment_revoked" }],
  [Event.Approved]: [{ kind: "approval_voided", transitions: ["T9", "T16", "T18"] }],
  [Event.ConflictDetected]: [{ kind: "conflict_cleared" }, { kind: "assignee_removed" }],
  [Event.Merged]: [],
  [Event.ClosedByOwner]: [],
  [Event.WithdrawnByAuthor]: [],
  [Event.ClosedBySystem]: [],
  [Event.InvitationSent]: [{ kind: "invitation_settled" }],
  [Event.InvitationAccepted]: [],
  [Event.MemberRemoved]: [],
  [Event.OwnershipTransferred]: [],
  [Event.CollaboratorAdded]: [{ kind: "collaboration_removed" }],
  [Event.CollaboratorRemoved]: [{ kind: "collaboration_removed" }],
};

export const isNotificationInvalidated = (
  eventType: EventType,
  trigger: InvalidationTrigger,
): boolean => {
  if (isPermanentEvent(eventType)) {
    return false;
  }
  return INVALIDATION_RULES[eventType].some((rule) => {
    if (rule.kind !== trigger.kind) {
      return false;
    }
    if (rule.transitions === undefined) {
      return true;
    }
    return trigger.transition !== undefined && rule.transitions.includes(trigger.transition);
  });
};

export interface MembershipTimeline {
  readonly userId: string;
  readonly active: boolean;
  /**
   * 最近一次成员关系解除时刻（02 §10）。重新加入后仍保留该值，
   * 隐藏判定只看本条通知是否早于它，因此历史项目类通知不恢复。
   */
  readonly removedAt: string | null;
}

/**
 * 通知可见性：读取时按当前成员关系重算，不信任写入时快照（02 §10）。
 * 账号级通知（projectId 为 null）不受项目成员关系影响。
 */
export const isNotificationVisible = (
  record: NotificationRecord,
  timeline: MembershipTimeline,
): boolean => {
  if (record.userId !== timeline.userId) {
    return false;
  }
  if (record.projectId === null) {
    return true;
  }
  if (timeline.removedAt !== null && record.occurredAt < timeline.removedAt) {
    return false;
  }
  if (!timeline.active) {
    return false;
  }
  return true;
};

export const filterVisibleNotifications = (
  records: readonly NotificationRecord[],
  timeline: MembershipTimeline,
): readonly NotificationRecord[] =>
  records.filter((record) => isNotificationVisible(record, timeline));

/** `unread_count` 与列表同源（03 §7），只统计可见且未读的条目。 */
export const unreadCount = (
  records: readonly NotificationRecord[],
  timeline: MembershipTimeline,
): number =>
  filterVisibleNotifications(records, timeline).filter((record) => record.read === false).length;

/** 02 §6：通知载荷只存事件类型与不透明 ID。 */
export const FORBIDDEN_PAYLOAD_KEYS: readonly string[] = [
  "title",
  "subject",
  "body",
  "content",
  "excerpt",
  "summary",
  "paragraph_content",
  "paragraph_text",
  "member_name",
  "display_name",
  "author_name",
  "reviewer_name",
  "project_name",
  "branch_name",
  "slug",
  "email",
];

export const ALLOWED_PAYLOAD_KEYS: readonly string[] = [
  "event_type",
  "resource_type",
  "resource_id",
  "project_id",
  "mr_id",
  "user_id",
  "target_user_id",
  "actor_user_id",
  "branch_id",
  "occurred_at",
];

export interface PayloadValidation {
  readonly ok: boolean;
  readonly forbiddenPaths: readonly string[];
  readonly unknownPaths: readonly string[];
}

const collectKeys = (value: unknown, path: string, out: string[]): void => {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectKeys(item, `${path}[${index}]`, out));
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const childPath = path === "" ? key : `${path}.${key}`;
      out.push(childPath);
      collectKeys(child, childPath, out);
    }
  }
};

/**
 * 递归扫描载荷键名。禁用键命中即失败；白名单只约束顶层键，
 * 因为嵌套结构里出现纯 ID 也是允许的（02 §6 只存不透明 ID）。
 */
export const validateNotificationPayload = (payload: unknown): PayloadValidation => {
  const paths: string[] = [];
  collectKeys(payload, "", paths);

  const forbidden = new Set(FORBIDDEN_PAYLOAD_KEYS);
  const allowed = new Set(ALLOWED_PAYLOAD_KEYS);

  const forbiddenPaths = paths
    .filter((path) => {
      const leaf = path.split(".").pop() ?? path;
      return forbidden.has(leaf);
    })
    .sort();
  const unknownPaths =
    payload !== null && typeof payload === "object" && !Array.isArray(payload)
      ? Object.keys(payload as Record<string, unknown>)
          .filter((key) => !allowed.has(key))
          .sort()
      : ["<not-an-object>"];

  return {
    ok: forbiddenPaths.length === 0 && unknownPaths.length === 0,
    forbiddenPaths,
    unknownPaths,
  };
};
