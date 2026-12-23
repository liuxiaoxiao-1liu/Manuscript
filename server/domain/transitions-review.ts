/**
 * 审阅段转移：T7 通过、T8 系统扫描、T9 解决冲突后重新提交。
 *
 * 规则来源：02 §3、02 §4、05 §4。T7/T8 的冲突判定必须在主干行锁内完成，
 * 锁序见 merge.ts 的 MERGE_LOCK_ORDER（02 §5）。
 */
import {
  allow,
  conflictOf,
  deny,
  guardAssignee,
  guardAuthor,
  guardMrVisible,
  guardStatus,
  nextState,
} from "./transition-kernel";
import type { TransitionDecision, TransitionInput } from "./transition-kernel";
import { ErrorCodes, Event, Status } from "./types";
import { buildNotificationPlans } from "./notifications";

export const t7 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T7", ErrorCodes.InvalidTransition);
  }
  const visibility = guardMrVisible(input);
  if (visibility) {
    return deny("T7", visibility);
  }
  const status = guardStatus(mr, [Status.InReviewAwaitingReviewer]);
  if (status) {
    return deny("T7", status);
  }
  const assignee = guardAssignee(mr, input.actor);
  if (assignee) {
    return deny("T7", assignee);
  }
  const intersection = conflictOf(input);
  if (intersection === null) {
    return deny("T7", ErrorCodes.InvalidTransition);
  }
  const anchor = input.main.token;
  if (intersection.length > 0) {
    return allow(
      "T7",
      nextState(mr, { status: Status.ApprovedConflicted, approvedBaseToken: anchor }),
      [],
      buildNotificationPlans(Event.ConflictDetected, {
        project: input.project,
        mr,
        actor: input.actor,
      }),
    );
  }
  return allow(
    "T7",
    nextState(mr, { status: Status.ApprovedPendingMerge, approvedBaseToken: anchor }),
    [],
    buildNotificationPlans(Event.Approved, {
      project: input.project,
      mr,
      actor: input.actor,
    }),
  );
};

/** 02 §3 T8：系统扫描已通过 MR，主干推进后复算交集。 */
export const t8 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T8", ErrorCodes.InvalidTransition);
  }
  const status = guardStatus(mr, [Status.ApprovedPendingMerge]);
  if (status) {
    return deny("T8", status);
  }
  if (mr.approvedBaseToken === null || mr.approvedBaseToken === input.main.token) {
    return deny("T8", ErrorCodes.InvalidTransition);
  }
  const intersection = conflictOf(input);
  if (intersection === null) {
    return deny("T8", ErrorCodes.InvalidTransition);
  }
  if (intersection.length > 0) {
    return allow(
      "T8",
      nextState(mr, { status: Status.ApprovedConflicted }),
      [],
      buildNotificationPlans(Event.ConflictDetected, {
        project: input.project,
        mr,
        actor: input.actor,
      }),
    );
  }
  // 无交集只刷新锚点，状态与轮次不动。
  return allow("T8", nextState(mr, { approvedBaseToken: input.main.token }));
};

/** 02 §3 T9：发起人解决冲突并重新提交。 */
export const t9 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T9", ErrorCodes.InvalidTransition);
  }
  const visibility = guardMrVisible(input);
  if (visibility) {
    return deny("T9", visibility);
  }
  const status = guardStatus(mr, [Status.ApprovedConflicted]);
  if (status) {
    return deny("T9", status);
  }
  const author = guardAuthor(mr, input.actor);
  if (author) {
    return deny("T9", author);
  }
  const roundNumber = mr.roundNumber + 1;
  return allow(
    "T9",
    nextState(mr, {
      status: Status.InReviewAwaitingReviewer,
      roundNumber,
      approvedBaseToken: null,
    }),
    [
      { type: "void_rounds", roundNumbers: [mr.roundNumber], voidedByEvent: "T9" },
      { type: "create_round", roundNumber },
      { type: "invalidate_notifications", eventTypes: [Event.ConflictDetected] },
    ],
    buildNotificationPlans(Event.Resubmitted, {
      project: input.project,
      mr,
      actor: input.actor,
    }),
  );
};

/**
 * 02 §3 T10 / T11 只做状态机合法性守卫；02 §5 的幂等回放、锚点对比、
 * 条件 UPDATE 与重试全部在 merge.ts，调用方以 merge.ts 的决策为准。
 */
