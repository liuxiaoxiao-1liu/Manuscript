/**
 * MR 工作流转移的统一分派入口：T1–T6、N1 / N2，以及协作者增删的守卫。
 *
 * 规则来源：02 §3（守卫 / 副作用 / 通知）、02 §5（合并链路与锁序）、
 * 05 §4（每条转移的正向与非法路径）。
 * 拆分：审阅段 T7–T9 见 transitions-review.ts，裁决区 T10–T16 见 transitions-owner.ts，
 * 成员驱动 T16a / T17–T21 见 membership-transitions.ts（仅为满足 AGENTS.md C-3）。
 */
import type { TransitionId } from "@contracts/enums";

import {
  evaluateT16a,
  evaluateT17,
  evaluateT18,
  evaluateT19,
  evaluateT20,
  evaluateT21,
} from "./membership-transitions";
import { buildNotificationPlans } from "./notifications";
import {
  allow,
  conflictOf,
  deny,
  guardAssignee,
  guardAuthor,
  guardMember,
  guardMrVisible,
  guardOwner,
  guardProjectWritable,
  guardStatus,
  hasOpenMr,
  nextState,
  validateAssigneeCandidate,
  validateCollaboratorCandidate,
} from "./transition-kernel";
import type { TransitionDecision, TransitionInput, TransitionKey } from "./transition-kernel";
import { ErrorCodes, Event, Status, memberCount, soleMemberId } from "./types";
import type { MrSnapshot, ProjectSnapshot } from "./types";
import type { Actor } from "./types";
import { decideWriteAccess } from "./visibility";
import type { OperationDecision } from "./visibility";
import { t10, t11, t12, t13, t14, t15, t16 } from "./transitions-owner";
import { t7, t8, t9 } from "./transitions-review";

export const createTransitionFor = (project: ProjectSnapshot): TransitionId =>
  memberCount(project) <= 1 ? "T2" : "T1";

/** 02 §3 T1：多人项目创建 MR。 */
const t1 = (input: TransitionInput): TransitionDecision => {
  const archived = guardProjectWritable(input.project);
  if (archived) {
    return deny("T1", archived);
  }
  const membership = guardMember(input.project, input.actor);
  if (membership) {
    return deny("T1", membership);
  }
  if (memberCount(input.project) <= 1) {
    // 02 §3 T1 守卫第三条在此兜底：单人项目应走 T2，重复提交返回 active_mr_exists。
    if (hasOpenMr(input.openMrs ?? [])) {
      return deny("T1", ErrorCodes.ActiveMrExists);
    }
    return deny("T1", ErrorCodes.InvalidTransition);
  }
  return allow(
    "T1",
    {
      status: Status.PendingAssignment,
      assigneeId: null,
      roundNumber: 1,
      approvedBaseToken: null,
      wasSelfReview: false,
      closeReason: null,
      mergeSnapshot: null,
    },
    [{ type: "insert_mr", status: Status.PendingAssignment, roundNumber: 1 }],
    buildNotificationPlans(Event.MrCreated, {
      project: input.project,
      mr: null,
      actor: input.actor,
    }),
  );
};

/** 02 §3 T2：单人项目创建，直接进入自审态。 */
const t2 = (input: TransitionInput): TransitionDecision => {
  const archived = guardProjectWritable(input.project);
  if (archived) {
    return deny("T2", archived);
  }
  const membership = guardMember(input.project, input.actor);
  if (membership) {
    return deny("T2", membership);
  }
  if (memberCount(input.project) !== 1) {
    return deny("T2", ErrorCodes.InvalidTransition);
  }
  if (soleMemberId(input.project) !== input.actor.userId) {
    return deny("T2", ErrorCodes.Forbidden);
  }
  if (hasOpenMr(input.openMrs ?? [])) {
    return deny("T2", ErrorCodes.ActiveMrExists);
  }
  return allow(
    "T2",
    {
      status: Status.ApprovedSelf,
      assigneeId: null,
      roundNumber: 1,
      approvedBaseToken: input.main.token,
      wasSelfReview: true,
      closeReason: null,
      mergeSnapshot: null,
    },
    [{ type: "insert_mr", status: Status.ApprovedSelf, roundNumber: 1 }],
    [],
  );
};

/** 02 §3 T3：主编写入审稿人。 */
const t3 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T3", ErrorCodes.InvalidTransition);
  }
  const visibility = guardMrVisible(input);
  if (visibility) {
    return deny("T3", visibility);
  }
  const ownership = guardOwner(input.project, input.actor);
  if (ownership) {
    return deny("T3", ownership);
  }
  const status = guardStatus(mr, [Status.PendingAssignment]);
  if (status) {
    return deny("T3", status);
  }
  const assigneeId = input.params?.assigneeCandidateId;
  const candidate = validateAssigneeCandidate(input.project, mr, assigneeId);
  if (candidate) {
    return deny("T3", candidate);
  }
  const assigned: MrSnapshot = { ...mr, assigneeId: assigneeId ?? null };
  return allow(
    "T3",
    nextState(mr, { status: Status.InReviewAwaitingReviewer, assigneeId: assigneeId ?? null }),
    [],
    buildNotificationPlans(Event.ReviewerAssigned, {
      project: input.project,
      mr: assigned,
      actor: input.actor,
    }),
  );
};

/** 02 §3 T4：审稿人拒绝指派。 */
const t4 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T4", ErrorCodes.InvalidTransition);
  }
  const visibility = guardMrVisible(input);
  if (visibility) {
    return deny("T4", visibility);
  }
  const status = guardStatus(mr, [Status.InReviewAwaitingReviewer]);
  if (status) {
    return deny("T4", status);
  }
  const assignee = guardAssignee(mr, input.actor);
  if (assignee) {
    return deny("T4", assignee);
  }
  return allow(
    "T4",
    nextState(mr, { status: Status.PendingAssignment, assigneeId: null }),
    [{ type: "invalidate_notifications", eventTypes: [Event.ReviewerAssigned] }],
    // 02 §3 T4、§6：事件与收件人以 §6 为唯一事实源。
    buildNotificationPlans(Event.AssignmentRejected, {
      project: input.project,
      mr,
      actor: input.actor,
    }),
  );
};

/** 02 §3 T5：审稿人请求修改。 */
const t5 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T5", ErrorCodes.InvalidTransition);
  }
  const visibility = guardMrVisible(input);
  if (visibility) {
    return deny("T5", visibility);
  }
  const status = guardStatus(mr, [Status.InReviewAwaitingReviewer]);
  if (status) {
    return deny("T5", status);
  }
  const assignee = guardAssignee(mr, input.actor);
  if (assignee) {
    return deny("T5", assignee);
  }
  return allow(
    "T5",
    nextState(mr, { status: Status.InReviewAwaitingAuthor }),
    [],
    buildNotificationPlans(Event.ChangesRequested, {
      project: input.project,
      mr,
      actor: input.actor,
    }),
  );
};

/** 02 §3 T6：发起人重新提交。 */
const t6 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T6", ErrorCodes.InvalidTransition);
  }
  const visibility = guardMrVisible(input);
  if (visibility) {
    return deny("T6", visibility);
  }
  const status = guardStatus(mr, [Status.InReviewAwaitingAuthor]);
  if (status) {
    return deny("T6", status);
  }
  const author = guardAuthor(mr, input.actor);
  if (author) {
    return deny("T6", author);
  }
  // 不变量 1 的延伸：待我修改必然存在被指派审稿人，缺失属于数据异常。
  if (mr.assigneeId === null) {
    return deny("T6", ErrorCodes.InvalidTransition);
  }
  const roundNumber = mr.roundNumber + 1;
  return allow(
    "T6",
    nextState(mr, { status: Status.InReviewAwaitingReviewer, roundNumber }),
    [{ type: "create_round", roundNumber }],
    buildNotificationPlans(Event.Resubmitted, {
      project: input.project,
      mr,
      actor: input.actor,
    }),
  );
};

/** N1：已通过态合并时主干推进但无段落交集（05 §4 N1）。 */
const n1 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("N1", ErrorCodes.InvalidTransition);
  }
  const status = guardStatus(mr, [Status.ApprovedPendingMerge]);
  if (status) {
    return deny("N1", status);
  }
  if (mr.approvedBaseToken === null || mr.approvedBaseToken === input.main.token) {
    return deny("N1", ErrorCodes.InvalidTransition);
  }
  const intersection = conflictOf(input);
  if (intersection === null || intersection.length > 0) {
    return deny("N1", ErrorCodes.InvalidTransition);
  }
  return deny("N1", ErrorCodes.MainAdvanced, {
    next: nextState(mr, { approvedBaseToken: input.main.token }),
  });
};

/** N2：已合并 MR 的合并重放，返回首次结果，不产生第二个版本。 */
const n2 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("N2", ErrorCodes.InvalidTransition);
  }
  if (mr.status !== Status.Merged) {
    return deny("N2", ErrorCodes.InvalidTransition);
  }
  return allow("N2", nextState(mr), [], []);
};

const REGISTRY: Readonly<Record<TransitionKey, (input: TransitionInput) => TransitionDecision>> = {
  T1: t1,
  T2: t2,
  T3: t3,
  T4: t4,
  T5: t5,
  T6: t6,
  T7: t7,
  T8: t8,
  T9: t9,
  T10: t10,
  T11: t11,
  T12: t12,
  T13: t13,
  T14: t14,
  T15: t15,
  T16: t16,
  T16a: evaluateT16a,
  T17: evaluateT17,
  T18: evaluateT18,
  T19: evaluateT19,
  T20: evaluateT20,
  T21: evaluateT21,
  N1: n1,
  N2: n2,
};

/** 转移守卫统一入口（01 §10 第二层）。 */
export const evaluateTransition = (
  key: TransitionKey,
  input: TransitionInput,
): TransitionDecision => REGISTRY[key](input);

export interface CollaboratorMutation {
  readonly project: ProjectSnapshot;
  readonly mr: MrSnapshot;
  readonly actor: Actor;
  readonly targetUserId: string | undefined;
}

/** 02 §11：增删协作者仅发起人；候选非法返回 collaborator_invalid。 */
export const evaluateCollaboratorAdd = (input: CollaboratorMutation): OperationDecision => {
  const permission = decideWriteAccess({
    project: input.project,
    actor: input.actor,
    action: "manage_collaborators",
    mr: input.mr,
  });
  if (!permission.allowed) {
    return permission;
  }
  const invalid = validateCollaboratorCandidate(input.project, input.mr, input.targetUserId);
  return invalid === null ? { allowed: true } : { allowed: false, code: invalid };
};

export const evaluateCollaboratorRemove = (input: CollaboratorMutation): OperationDecision => {
  const permission = decideWriteAccess({
    project: input.project,
    actor: input.actor,
    action: "manage_collaborators",
    mr: input.mr,
  });
  if (!permission.allowed) {
    return permission;
  }
  if (input.targetUserId === undefined || !input.mr.collaboratorIds.includes(input.targetUserId)) {
    return { allowed: false, code: ErrorCodes.CollaboratorInvalid };
  }
  return { allowed: true };
};
