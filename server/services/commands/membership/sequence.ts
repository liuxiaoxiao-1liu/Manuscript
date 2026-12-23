/**
 * 把领域序列的决策对齐回具体 MR。
 *
 * 领域层的 TransitionDecision 不携带 mrId（保持纯函数），而持久化必须按 MR 行做条件 UPDATE。
 * 本模块按 membership-sequence.ts 的固定遍历顺序把决策与 MR 一一配对，同时记录每条决策
 * 执行前应看到的 (status, round_number)，供仓储条件 UPDATE 使用；顺序不符立即抛错。
 */
import {
  executeMembershipChange,
  isTerminalStatus,
  memberCount,
  planPreviousOwnerUnassignments,
  Status,
} from "@server/domain";
import type {
  Actor,
  MainRevisionSummary,
  MembershipChange,
  MembershipChangeInput,
  MembershipSequence,
  MrSnapshot,
  ProjectSnapshot,
  TransitionDecision,
} from "@server/domain";

export interface PlannedTransition {
  readonly mrId: string;
  readonly expectedStatus: MrSnapshot["status"];
  readonly expectedRoundNumber: number;
  readonly decision: TransitionDecision;
}

export interface SequenceExecution {
  readonly sequence: MembershipSequence;
  readonly transitions: readonly PlannedTransition[];
}

const applyNext = (mr: MrSnapshot, decision: TransitionDecision): MrSnapshot => {
  const next = decision.next;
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

interface PairingState {
  readonly decisions: readonly TransitionDecision[];
  readonly output: PlannedTransition[];
  cursor: number;
  readonly working: MrSnapshot[];
}

function takeDecision(state: PairingState, transition: string): TransitionDecision {
  const decision = state.decisions[state.cursor];
  if (decision === undefined || decision.transition !== transition) {
    throw new Error(
      `成员序列决策对齐失败：期望 ${transition}，实际 ${String(decision?.transition)}`,
    );
  }
  state.cursor += 1;
  return decision;
}

function record(
  state: PairingState,
  index: number,
  mr: MrSnapshot,
  decision: TransitionDecision,
): void {
  state.output.push({
    mrId: mr.id,
    expectedStatus: mr.status,
    expectedRoundNumber: mr.roundNumber,
    decision,
  });
  state.working[index] = applyNext(mr, decision);
}

function pairCloseStage(
  change: MembershipChange,
  project: ProjectSnapshot,
  state: PairingState,
): void {
  if (change.kind === "invitation_accepted") {
    return;
  }
  // 02 §8：最后一名成员退出（或项目已归档）时，全部未结 MR 走 T17（与领域序列一致）。
  const archived = project.archived || memberCount(project) === 0;
  state.working.forEach((mr, index) => {
    if (isTerminalStatus(mr.status)) {
      return;
    }
    if (!archived && mr.authorId !== change.userId) {
      return;
    }
    record(state, index, mr, takeDecision(state, "T17"));
  });
  state.working.forEach((mr, index) => {
    if (!isTerminalStatus(mr.status) && mr.assigneeId === change.userId) {
      record(state, index, mr, takeDecision(state, "T18"));
    }
  });
}

function pairSingleMemberRecompute(state: PairingState): void {
  const openNow = state.working.filter((mr) => !isTerminalStatus(mr.status));
  if (openNow.length === 0) {
    return;
  }
  if (openNow.length > 1) {
    // T21 的候选集基于同一时刻的未结集合，逐条配对时不得收窄（与领域序列一致）。
    state.working.forEach((mr, index) => {
      if (!isTerminalStatus(mr.status)) {
        record(state, index, mr, takeDecision(state, "T21"));
      }
    });
    return;
  }
  const only = openNow[0];
  if (only === undefined) {
    return;
  }
  const index = state.working.findIndex((mr) => mr.id === only.id);
  record(state, index, only, takeDecision(state, "T19"));
}

function pairRecomputeStage(project: ProjectSnapshot, state: PairingState): void {
  if (memberCount(project) === 1) {
    pairSingleMemberRecompute(state);
    return;
  }
  state.working.forEach((mr, index) => {
    if (!isTerminalStatus(mr.status) && mr.status === Status.ApprovedSelf) {
      record(state, index, mr, takeDecision(state, "T16a"));
    }
  });
}

function pairStage(
  decisions: readonly TransitionDecision[],
  run: (state: PairingState) => void,
  working: MrSnapshot[],
  output: PlannedTransition[],
): void {
  if (decisions.length === 0) {
    return;
  }
  const state: PairingState = { decisions, output, cursor: 0, working };
  run(state);
  if (state.cursor !== decisions.length) {
    throw new Error("成员序列决策数量与 MR 配对不一致");
  }
}

export function planMembershipSequence(input: MembershipChangeInput): SequenceExecution {
  const sequence = executeMembershipChange(input);
  const output: PlannedTransition[] = [];
  const working = input.mrs.map((mr) => mr);
  const [closeStep, recomputeStep] = sequence.steps;
  if (closeStep === undefined || recomputeStep === undefined) {
    throw new Error("成员序列缺少固定阶段（02 §4）");
  }
  pairStage(
    closeStep.decisions,
    (state) => pairCloseStage(input.change, input.project, state),
    working,
    output,
  );
  pairStage(
    recomputeStep.decisions,
    (state) => pairRecomputeStage(input.project, state),
    working,
    output,
  );
  return { sequence, transitions: output };
}

export interface TransferUnassignmentInput {
  readonly project: ProjectSnapshot;
  readonly actor: Actor;
  readonly now: string;
  readonly main: MainRevisionSummary;
  readonly mrs: readonly MrSnapshot[];
}

/** T20 交接：把领域层的旧主编 T18 决策配成带期望状态/轮次的可落库计划。 */
export function planTransferUnassignments(
  input: TransferUnassignmentInput,
): readonly PlannedTransition[] {
  return planPreviousOwnerUnassignments(input).map(({ mr, decision }) => ({
    mrId: mr.id,
    expectedStatus: mr.status,
    expectedRoundNumber: mr.roundNumber,
    decision,
  }));
}
