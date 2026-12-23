/**
 * 成员变化驱动的转移：T16a 与 T17–T21。
 *
 * 规则来源：02 §3（T16a/T17–T21 的守卫与副作用）、02 §8（移除与归档的处置）。
 * 02 §4 的固定执行顺序见 membership-sequence.ts。
 */
import { buildNotificationPlans } from "./notifications";
import { allow, deny, guardNotTerminal, guardOwner, nextState } from "./transition-kernel";
import type { DomainEffect, TransitionDecision, TransitionInput } from "./transition-kernel";
import {
  CloseReasons,
  ErrorCodes,
  Event,
  Status,
  isActiveMember,
  isTerminalStatus,
  memberCount,
  soleMemberId,
} from "./types";
import type { Actor, MainRevisionSummary, MrSnapshot, ProjectSnapshot } from "./types";

const isApprovedStatus = (mr: MrSnapshot): boolean =>
  mr.status === Status.ApprovedPendingMerge || mr.status === Status.ApprovedConflicted;

/** 02 §3 T16a：成员数 > 1 时自审资格失效。 */
export const evaluateT16a = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T16a", ErrorCodes.InvalidTransition);
  }
  if (memberCount(input.project) <= 1) {
    return deny("T16a", ErrorCodes.InvalidTransition);
  }
  if (mr.status !== Status.ApprovedSelf) {
    return deny("T16a", ErrorCodes.InvalidTransition);
  }
  const roundNumber = mr.roundNumber + 1;
  const notifications = buildNotificationPlans(Event.MrCreated, {
    project: input.project,
    mr,
    actor: input.actor,
    excludeUserIds: input.actor.userId === null ? [] : [input.actor.userId],
  });
  return allow(
    "T16a",
    nextState(mr, {
      status: Status.PendingAssignment,
      roundNumber,
      approvedBaseToken: null,
      wasSelfReview: true,
    }),
    [
      { type: "void_rounds", roundNumbers: [mr.roundNumber], voidedByEvent: "T16a" },
      { type: "create_round", roundNumber },
    ],
    notifications,
  );
};

/** 02 §3 T17：发起人被移除，或项目归档。 */
export const evaluateT17 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T17", ErrorCodes.InvalidTransition);
  }
  const terminal = guardNotTerminal(mr);
  if (terminal) {
    return deny("T17", terminal);
  }
  return allow(
    "T17",
    nextState(mr, { status: Status.Closed, closeReason: CloseReasons.SystemClosed }),
    [],
    buildNotificationPlans(Event.ClosedBySystem, {
      project: input.project,
      mr,
      actor: input.actor,
    }),
  );
};

/** 02 §3 T18：审稿人被移除或退出。 */
export const evaluateT18 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T18", ErrorCodes.InvalidTransition);
  }
  const terminal = guardNotTerminal(mr);
  if (terminal) {
    return deny("T18", terminal);
  }
  if (mr.assigneeId === null) {
    return deny("T18", ErrorCodes.InvalidTransition);
  }
  const wasApproved = isApprovedStatus(mr);
  const roundNumber = wasApproved ? mr.roundNumber + 1 : mr.roundNumber;
  const effects: readonly DomainEffect[] = wasApproved
    ? [
        { type: "void_rounds", roundNumbers: [mr.roundNumber], voidedByEvent: "T18" },
        { type: "create_round", roundNumber },
      ]
    : [];

  return allow(
    "T18",
    nextState(mr, {
      status: Status.PendingAssignment,
      assigneeId: null,
      approvedBaseToken: null,
      roundNumber,
    }),
    [
      ...effects,
      {
        type: "invalidate_notifications",
        eventTypes: [
          Event.ReviewerAssigned,
          Event.Resubmitted,
          Event.Approved,
          Event.ConflictDetected,
        ],
      },
    ],
    // 02 §3 T18、§6：事件与收件人以 §6 为唯一事实源。
    buildNotificationPlans(Event.AssignmentRejected, {
      project: input.project,
      mr,
      actor: input.actor,
    }),
  );
};

export interface PreviousOwnerUnassignmentInput {
  /** 交接完成后的项目快照：旧主编 OWNER 已撤销、新主编 OWNER 已授予。 */
  readonly project: ProjectSnapshot;
  /** 旧主编。 */
  readonly actor: Actor;
  readonly now: string;
  readonly main: MainRevisionSummary;
  readonly mrs: readonly MrSnapshot[];
}

export interface PreviousOwnerUnassignment {
  readonly mr: MrSnapshot;
  readonly decision: TransitionDecision;
}

/**
 * T20 交接后旧主编的审稿指派处置：旧主编是任一未结 MR 的被指派审稿人时按 T18 退回待指派。
 * 只跑 T18，不触发 T17 / T16a / T19 / T21，避免误关旧主编发起的 MR（不变量 1、2）。
 */
export const planPreviousOwnerUnassignments = (
  input: PreviousOwnerUnassignmentInput,
): readonly PreviousOwnerUnassignment[] => {
  const previousOwnerId = input.actor.userId;
  if (previousOwnerId === null) {
    return [];
  }
  const decisions: PreviousOwnerUnassignment[] = [];
  for (const mr of input.mrs) {
    if (isTerminalStatus(mr.status) || mr.assigneeId !== previousOwnerId) {
      continue;
    }
    const decision = evaluateT18({
      project: input.project,
      mr,
      actor: input.actor,
      now: input.now,
      main: input.main,
      openMrs: input.mrs,
    });
    if (!decision.allowed) {
      throw new Error(
        `T20 交接触发的 T18 未产生有效决策：mr=${mr.id}，code=${String(decision.code)}`,
      );
    }
    decisions.push({ mr, decision });
  }
  return decisions;
};

/** 02 §3 T19：成员数 = 1 且发起人 = 唯一成员。 */
export const evaluateT19 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T19", ErrorCodes.InvalidTransition);
  }
  const terminal = guardNotTerminal(mr);
  if (terminal) {
    return deny("T19", terminal);
  }
  if (memberCount(input.project) !== 1 || soleMemberId(input.project) !== mr.authorId) {
    return deny("T19", ErrorCodes.InvalidTransition);
  }
  return allow(
    "T19",
    nextState(mr, {
      status: Status.ApprovedSelf,
      approvedBaseToken: input.main.token,
      wasSelfReview: true,
    }),
  );
};

/** 02 §3 T20：主编交接。 */
export const evaluateT20 = (input: TransitionInput): TransitionDecision => {
  const ownership = guardOwner(input.project, input.actor);
  if (ownership) {
    return deny("T20", ownership);
  }
  const targetUserId = input.params?.transferTargetId;
  if (
    targetUserId === undefined ||
    targetUserId === "" ||
    input.actor.userId === null ||
    targetUserId === input.actor.userId ||
    !isActiveMember(input.project, targetUserId)
  ) {
    return deny("T20", ErrorCodes.TransferTargetInvalid);
  }
  const notifications = buildNotificationPlans(Event.OwnershipTransferred, {
    project: input.project,
    mr: input.mr,
    actor: input.actor,
    previousOwnerId: input.actor.userId,
    nextOwnerId: targetUserId,
  });
  return allow(
    "T20",
    input.mr === null ? null : nextState(input.mr),
    [
      {
        type: "transfer_ownership",
        fromUserId: input.actor.userId,
        toUserId: targetUserId,
      },
      { type: "remove_collaborator", userId: targetUserId },
    ],
    notifications,
  );
};

/** 02 §3 T21：`created_at` 升序、同刻按 id 字典序。 */
export const orderForSingleMemberSweep = (mrs: readonly MrSnapshot[]): readonly MrSnapshot[] =>
  [...mrs].sort((left, right) => {
    if (left.createdAt !== right.createdAt) {
      return left.createdAt < right.createdAt ? -1 : 1;
    }
    return left.id.localeCompare(right.id);
  });

/** 02 §3 T21 候选集：未结 MR 中发起人 = 唯一成员的子集。 */
export const singleMemberCandidates = (
  project: ProjectSnapshot,
  mrs: readonly MrSnapshot[],
): readonly MrSnapshot[] => {
  const sole = soleMemberId(project);
  if (sole === null) {
    return [];
  }
  return mrs.filter((mr) => !isTerminalStatus(mr.status) && mr.authorId === sole);
};

export const pickSingleMemberSurvivor = (
  project: ProjectSnapshot,
  mrs: readonly MrSnapshot[],
): MrSnapshot | null => orderForSingleMemberSweep(singleMemberCandidates(project, mrs))[0] ?? null;

/**
 * 02 §3 T21：候选集最早一条走 T19，其余未结 MR 全部走 T17。
 * 候选集只含发起人为唯一成员的 MR，因此 T19 的发起人守卫必然满足。
 */
export const evaluateT21 = (input: TransitionInput): TransitionDecision => {
  const mr = input.mr;
  if (mr === null) {
    return deny("T21", ErrorCodes.InvalidTransition);
  }
  if (memberCount(input.project) !== 1) {
    return deny("T21", ErrorCodes.InvalidTransition);
  }
  const open = (input.openMrs ?? []).filter((candidate) => !isTerminalStatus(candidate.status));
  if (open.length <= 1) {
    return deny("T21", ErrorCodes.InvalidTransition);
  }
  const survivor = pickSingleMemberSurvivor(input.project, open);
  const survivorId = survivor === null ? null : survivor.id;
  const inner =
    survivorId !== null && mr.id === survivorId ? evaluateT19(input) : evaluateT17(input);
  return { ...inner, transition: "T21" };
};
