/**
 * 裁决区转移：T10 / T11 合并、T12 关闭、T13 撤回、T14 撤销指派、T15 改派、T16 退回。
 *
 * 规则来源：02 §3、02 §5（合并四步在 merge.ts）、05 §4。
 * T10 / T11 只做状态机合法性守卫；幂等回放、锚点对比与重试由 merge.ts 负责。
 */
import type { MrStatus } from "@contracts/enums";

import { buildNotificationPlans } from "./notifications";
import type { NotificationPlan } from "./notifications";
import {
  allow,
  deny,
  guardAuthor,
  guardMrVisible,
  guardNotTerminal,
  guardOwner,
  guardStatus,
  nextState,
  validateAssigneeCandidate,
} from "./transition-kernel";
import type { TransitionDecision, TransitionInput } from "./transition-kernel";
import { CloseReasons, ErrorCodes, Event, Status } from "./types";
import type { MrSnapshot } from "./types";
import { hasSelfReviewEligibility } from "./visibility";
import { evaluateT16a } from "./membership-transitions";

const mergedNotifications = (input: TransitionInput, mr: MrSnapshot): readonly NotificationPlan[] =>
  buildNotificationPlans(Event.Merged, { project: input.project, mr, actor: input.actor });

/** 05 §4 T13：可撤回的状态集合；`approved_self` 不在其中（05 §4「T13 非法」）。 */
const WITHDRAWABLE_STATUSES: readonly MrStatus[] = [
  Status.PendingAssignment,
  Status.InReviewAwaitingReviewer,
  Status.InReviewAwaitingAuthor,
  Status.ApprovedPendingMerge,
  Status.ApprovedConflicted,
];

/** 02 §3 T14 / T15：可以撤销或改派指派的状态。 */
const REASSIGNABLE_STATUSES: readonly MrStatus[] = [
  Status.InReviewAwaitingReviewer,
  Status.InReviewAwaitingAuthor,
];

/** 02 §3 T16：主编退回的入口状态。 */
const OWNER_RETURNABLE_STATUSES: readonly MrStatus[] = [
  Status.ApprovedPendingMerge,
  Status.ApprovedConflicted,
];

export const t10 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T10", ErrorCodes.InvalidTransition);
  }
  const visibility = guardMrVisible(input);
  if (visibility) {
    return deny("T10", visibility);
  }
  const ownership = guardOwner(input.project, input.actor);
  if (ownership) {
    return deny("T10", ownership);
  }
  const status = guardStatus(mr, [Status.ApprovedPendingMerge]);
  if (status) {
    return deny("T10", status);
  }
  const expected = input.params?.expectedMainRevisionToken ?? null;
  if (expected === null) {
    return deny("T10", ErrorCodes.MissingRevision);
  }
  return allow(
    "T10",
    nextState(mr, { status: Status.Merged }),
    [
      {
        type: "write_main_revision",
        versionNo: input.main.versionNo + 1,
        seq: input.main.seq + 1,
      },
    ],
    mergedNotifications(input, mr),
  );
};

export const t11 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T11", ErrorCodes.InvalidTransition);
  }
  const visibility = guardMrVisible(input);
  if (visibility) {
    return deny("T11", visibility);
  }
  const ownership = guardOwner(input.project, input.actor);
  if (ownership) {
    return deny("T11", ownership);
  }
  const status = guardStatus(mr, [Status.ApprovedSelf]);
  if (status) {
    return deny("T11", status);
  }
  const expected = input.params?.expectedMainRevisionToken ?? null;
  if (expected === null) {
    return deny("T11", ErrorCodes.MissingRevision);
  }
  if (!hasSelfReviewEligibility(input.project, mr)) {
    // 02 §5 ④：并发窗口下的防御性复核，失败返 409 并走 T16a。
    const recovery = evaluateT16a(input);
    return deny("T11", ErrorCodes.SelfReviewNoLongerValid, {
      next: recovery.next,
      effects: recovery.effects,
      notifications: recovery.notifications,
    });
  }
  return allow(
    "T11",
    nextState(mr, { status: Status.Merged }),
    [
      {
        type: "write_main_revision",
        versionNo: input.main.versionNo + 1,
        seq: input.main.seq + 1,
      },
    ],
    [],
  );
};

/** 02 §3 T12：主编关闭。 */
export const t12 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T12", ErrorCodes.InvalidTransition);
  }
  const visibility = guardMrVisible(input);
  if (visibility) {
    return deny("T12", visibility);
  }
  const ownership = guardOwner(input.project, input.actor);
  if (ownership) {
    return deny("T12", ownership);
  }
  const terminal = guardNotTerminal(mr);
  if (terminal) {
    return deny("T12", terminal);
  }
  return allow(
    "T12",
    nextState(mr, { status: Status.Closed, closeReason: CloseReasons.OwnerClosed }),
    [],
    buildNotificationPlans(Event.ClosedByOwner, {
      project: input.project,
      mr,
      actor: input.actor,
    }),
  );
};

/** 02 §3 T13：仅发起人可撤回自己的 MR（01 §9 第 10 条）。 */
export const t13 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T13", ErrorCodes.InvalidTransition);
  }
  const visibility = guardMrVisible(input);
  if (visibility) {
    return deny("T13", visibility);
  }
  const author = guardAuthor(mr, input.actor);
  if (author) {
    return deny("T13", author);
  }
  const status = guardStatus(mr, WITHDRAWABLE_STATUSES);
  if (status) {
    return deny("T13", status);
  }
  return allow(
    "T13",
    nextState(mr, { status: Status.Closed, closeReason: CloseReasons.AuthorWithdrawn }),
    [],
    buildNotificationPlans(Event.WithdrawnByAuthor, {
      project: input.project,
      mr,
      actor: input.actor,
    }),
  );
};

/** 02 §3 T14：主编撤销指派；主编即发起人时禁止（防止绕过评审）。 */
export const t14 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T14", ErrorCodes.InvalidTransition);
  }
  const visibility = guardMrVisible(input);
  if (visibility) {
    return deny("T14", visibility);
  }
  const ownership = guardOwner(input.project, input.actor);
  if (ownership) {
    return deny("T14", ownership);
  }
  const status = guardStatus(mr, REASSIGNABLE_STATUSES);
  if (status) {
    return deny("T14", status);
  }
  if (mr.authorId === input.actor.userId) {
    return deny("T14", ErrorCodes.Forbidden);
  }
  return allow(
    "T14",
    nextState(mr, { status: Status.PendingAssignment, assigneeId: null }),
    [{ type: "invalidate_notifications", eventTypes: [Event.ReviewerAssigned] }],
    [],
  );
};

/** 02 §3 T15：主编改派；新候选必须合法，原审稿人通知失效。 */
export const t15 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T15", ErrorCodes.InvalidTransition);
  }
  const visibility = guardMrVisible(input);
  if (visibility) {
    return deny("T15", visibility);
  }
  const ownership = guardOwner(input.project, input.actor);
  if (ownership) {
    return deny("T15", ownership);
  }
  const status = guardStatus(mr, REASSIGNABLE_STATUSES);
  if (status) {
    return deny("T15", status);
  }
  if (mr.authorId === input.actor.userId) {
    return deny("T15", ErrorCodes.Forbidden);
  }
  const assigneeId = input.params?.assigneeCandidateId;
  const candidate = validateAssigneeCandidate(input.project, mr, assigneeId);
  if (candidate) {
    return deny("T15", candidate);
  }
  const assigned: MrSnapshot = { ...mr, assigneeId: assigneeId ?? null };
  return allow(
    "T15",
    nextState(mr, { assigneeId: assigneeId ?? null }),
    [{ type: "invalidate_notifications", eventTypes: [Event.ReviewerAssigned] }],
    buildNotificationPlans(Event.ReviewerAssigned, {
      project: input.project,
      mr: assigned,
      actor: input.actor,
    }),
  );
};

/** 02 §3 T16：主编退回，已通过作废并重新评审。 */
export const t16 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T16", ErrorCodes.InvalidTransition);
  }
  const visibility = guardMrVisible(input);
  if (visibility) {
    return deny("T16", visibility);
  }
  const ownership = guardOwner(input.project, input.actor);
  if (ownership) {
    return deny("T16", ownership);
  }
  const status = guardStatus(mr, OWNER_RETURNABLE_STATUSES);
  if (status) {
    return deny("T16", status);
  }
  if (mr.assigneeId === null) {
    return deny("T16", ErrorCodes.InvalidTransition);
  }
  const roundNumber = mr.roundNumber + 1;
  return allow(
    "T16",
    nextState(mr, {
      status: Status.InReviewAwaitingReviewer,
      roundNumber,
      approvedBaseToken: null,
    }),
    [
      { type: "void_rounds", roundNumbers: [mr.roundNumber], voidedByEvent: "T16" },
      { type: "create_round", roundNumber },
      { type: "invalidate_notifications", eventTypes: [Event.Approved] },
    ],
    // 02 §3 T16、§6：事件与收件人以 §6 为唯一事实源。
    buildNotificationPlans(Event.ChangesRequested, {
      project: input.project,
      mr,
      actor: input.actor,
    }),
  );
};
