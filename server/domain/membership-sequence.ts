/**
 * 02 §4 成员变化的固定执行顺序：关闭或解指派 → 自审资格重算 → outbox。
 *
 * 规则来源：02 §4、02 §8（移除与归档的处置）、02 §6（聚合通知只投递一条）。
 * 拆自 membership-transitions.ts，仅为满足 AGENTS.md C-3 的文件长度约束。
 */
import { buildNotificationPlans } from "./notifications";
import type { NotificationPlan } from "./notifications";
import {
  evaluateT16a,
  evaluateT17,
  evaluateT18,
  evaluateT19,
  evaluateT21,
} from "./membership-transitions";
import type {
  DomainEffect,
  NextMrState,
  TransitionDecision,
  TransitionInput,
  TransitionParams,
} from "./transition-kernel";
import { Event, Status, isTerminalStatus, memberCount } from "./types";
import type { Actor, MainRevisionSummary, MrSnapshot, ProjectSnapshot } from "./types";

export type MembershipChangeKind = "member_removed" | "member_left" | "invitation_accepted";

export interface MembershipChange {
  readonly kind: MembershipChangeKind;
  readonly userId: string;
}

/** 02 §8：成员离开时需要标记的分支子集（只依赖领域所需的最少字段）。 */
export interface MembershipBranch {
  readonly id: string;
  readonly ownerId: string;
  readonly abandoned: boolean;
}

export interface MembershipChangeInput {
  /** 变更**前**的项目快照，用于成员移除通知的收件人。 */
  readonly before: ProjectSnapshot;
  /** 变更**后**的项目快照，用于自审资格重算。 */
  readonly project: ProjectSnapshot;
  readonly actor: Actor;
  readonly now: string;
  readonly main: MainRevisionSummary;
  readonly change: MembershipChange;
  readonly mrs: readonly MrSnapshot[];
  /** 缺省时从 `mrs` 的 branch 字段补全，避免调用方漏传时漏标分支。 */
  readonly branches?: readonly MembershipBranch[];
}

export type MembershipStage = "close_or_unassign" | "self_review_recompute" | "outbox";

export interface MembershipSequenceStep {
  readonly stage: MembershipStage;
  readonly decisions: readonly TransitionDecision[];
}

export interface MembershipSequence {
  /** 顺序即 02 §4 的执行顺序，调用方不得重排。 */
  readonly steps: readonly MembershipSequenceStep[];
  readonly notifications: readonly NotificationPlan[];
  /** 02 §8 / 01 §5.2：成员离开时对其分支产生的领域副作用。 */
  readonly effects: readonly DomainEffect[];
  /** 02 §8：最后一名成员退出（或项目已归档）时为 true，全部未结 MR 走 T17。 */
  readonly archived: boolean;
}

const transitionInput = (
  base: MembershipChangeInput,
  mr: MrSnapshot,
  openMrs: readonly MrSnapshot[],
  params: TransitionParams = {},
): TransitionInput => ({
  project: base.project,
  mr,
  actor: base.actor,
  now: base.now,
  main: base.main,
  openMrs,
  params,
});

const applyNext = (mr: MrSnapshot, next: NextMrState | null): MrSnapshot => {
  if (next === null) {
    return mr;
  }
  return {
    ...mr,
    status: next.status,
    assigneeId: next.assigneeId,
    roundNumber: next.roundNumber,
    approvedBaseToken: next.approvedBaseToken,
    wasSelfReview: next.wasSelfReview,
    closeReason: next.closeReason,
    mergeSnapshot: next.mergeSnapshot,
  };
};

/** 02 §6：一次成员移除不管关掉多少 MR，同一聚合事件只投递一条。 */
const mergeAggregatedPlans = (plans: readonly NotificationPlan[]): readonly NotificationPlan[] => {
  const result: NotificationPlan[] = [];
  const aggregateIndex = new Map<string, number>();
  for (const plan of plans) {
    if (!plan.aggregate) {
      result.push(plan);
      continue;
    }
    const key = `${plan.eventType}::${plan.audience}`;
    const existing = aggregateIndex.get(key);
    if (existing === undefined) {
      aggregateIndex.set(key, result.length);
      result.push(plan);
      continue;
    }
    const previous = result[existing];
    if (previous !== undefined) {
      result[existing] = {
        ...previous,
        recipientIds: [...new Set([...previous.recipientIds, ...plan.recipientIds])].sort(),
      };
    }
  }
  return result;
};

const branchesOf = (input: MembershipChangeInput): readonly MembershipBranch[] => {
  if (input.branches !== undefined) {
    return input.branches;
  }
  const seen = new Map<string, MembershipBranch>();
  for (const mr of input.mrs) {
    if (!seen.has(mr.branchId)) {
      seen.set(mr.branchId, {
        id: mr.branchId,
        ownerId: mr.branchOwnerId,
        abandoned: mr.branchAbandoned,
      });
    }
  }
  return [...seen.values()];
};

/** 02 §8 / 01 §5.2：移除或退出时标记该成员拥有的分支。 */
const abandonedBranchEffects = (input: MembershipChangeInput): readonly DomainEffect[] => {
  if (input.change.kind === "invitation_accepted") {
    return [];
  }
  return branchesOf(input)
    .filter((branch) => branch.ownerId === input.change.userId && !branch.abandoned)
    .map((branch): DomainEffect => ({ type: "mark_branch_abandoned", branchId: branch.id }));
};

const membershipNotificationPlans = (input: MembershipChangeInput): readonly NotificationPlan[] => {
  if (input.change.kind === "invitation_accepted") {
    return buildNotificationPlans(Event.InvitationAccepted, {
      project: input.before,
      mr: null,
      actor: input.actor,
    });
  }
  // 01 §4 固定 17 个 event_type，退出复用 member_removed（01 §5.2 收一条账号级通知）。
  return buildNotificationPlans(Event.MemberRemoved, {
    project: input.before,
    mr: null,
    actor: input.actor,
    removedUserId: input.change.userId,
  })
    .map((plan) =>
      plan.audience === "project"
        ? {
            ...plan,
            recipientIds: plan.recipientIds.filter((id) => id !== input.change.userId),
          }
        : plan,
    )
    .filter((plan) => plan.recipientIds.length > 0);
};

/** 02 §8：最后一名成员退出（或项目已归档）时，全部未结 MR 走 T17。 */
const isArchivedAfterChange = (input: MembershipChangeInput): boolean =>
  input.project.archived || memberCount(input.project) === 0;

const runCloseStage = (
  input: MembershipChangeInput,
  working: MrSnapshot[],
): TransitionDecision[] => {
  const decisions: TransitionDecision[] = [];
  if (input.change.kind === "invitation_accepted") {
    return decisions;
  }
  const archivedAfter = isArchivedAfterChange(input);
  working.forEach((mr, index) => {
    if (isTerminalStatus(mr.status)) {
      return;
    }
    if (!archivedAfter && mr.authorId !== input.change.userId) {
      return;
    }
    const decision = evaluateT17(transitionInput(input, mr, working));
    decisions.push(decision);
    working[index] = applyNext(mr, decision.next);
  });
  working.forEach((mr, index) => {
    if (!isTerminalStatus(mr.status) && mr.assigneeId === input.change.userId) {
      const decision = evaluateT18(transitionInput(input, mr, working));
      decisions.push(decision);
      working[index] = applyNext(mr, decision.next);
    }
  });
  return decisions;
};

const runRecomputeStage = (
  input: MembershipChangeInput,
  working: MrSnapshot[],
): TransitionDecision[] => {
  const recompute: TransitionDecision[] = [];
  const openNow = working.filter((mr) => !isTerminalStatus(mr.status));
  if (openNow.length === 0) {
    return recompute;
  }
  if (memberCount(input.project) === 1) {
    if (openNow.length > 1) {
      // T21 的候选与排序基于同一时刻的未结集合，逐条应用时不得用收窄后的集合重算，
      // 否则后处理的 MR 会因「未结 < 2」被拒而悬空（02 §3 T21）。
      const sweep = openNow;
      working.forEach((mr, index) => {
        if (!isTerminalStatus(mr.status)) {
          const decision = evaluateT21(transitionInput(input, mr, sweep));
          if (!decision.allowed) {
            // 07 §4：悬空 MR 属于数据或调用错误，不允许静默留下未结状态。
            throw new Error(`T21 未产生有效决策：mr=${mr.id}，code=${String(decision.code)}`);
          }
          recompute.push(decision);
          working[index] = applyNext(mr, decision.next);
        }
      });
      return recompute;
    }
    const only = openNow[0];
    if (only !== undefined) {
      const index = working.indexOf(only);
      const decision = evaluateT19(transitionInput(input, only, working));
      recompute.push(decision);
      working[index] = applyNext(only, decision.next);
    }
    return recompute;
  }
  working.forEach((mr, index) => {
    if (!isTerminalStatus(mr.status) && mr.status === Status.ApprovedSelf) {
      const decision = evaluateT16a(transitionInput(input, mr, working));
      recompute.push(decision);
      working[index] = applyNext(mr, decision.next);
    }
  });
  return recompute;
};

/**
 * 02 §4：成员移除 / 退出 / 邀请接受必须按 关闭或解指派 → 自审重算 → outbox
 * 的顺序在同一事务内执行，否则不变量 2 会被瞬时破坏。
 */
export const executeMembershipChange = (input: MembershipChangeInput): MembershipSequence => {
  const working = input.mrs.map((mr) => mr);
  const closeOrUnassign = runCloseStage(input, working);
  const recompute = runRecomputeStage(input, working);
  const collected: NotificationPlan[] = [
    ...closeOrUnassign.flatMap((decision) => decision.notifications),
    ...recompute.flatMap((decision) => decision.notifications),
    ...membershipNotificationPlans(input),
  ];
  return {
    steps: [
      { stage: "close_or_unassign", decisions: closeOrUnassign },
      { stage: "self_review_recompute", decisions: recompute },
      { stage: "outbox", decisions: [] },
    ],
    notifications: mergeAggregatedPlans(collected),
    effects: abandonedBranchEffects(input),
    archived: isArchivedAfterChange(input),
  };
};
