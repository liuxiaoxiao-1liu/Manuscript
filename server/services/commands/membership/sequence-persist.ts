/**
 * 02 §4 成员变化序列的持久化：条件 UPDATE MR 行、落轮次副作用、最后写通知与 outbox。
 *
 * 02 §8：所有写操作条件 UPDATE 并检查影响行数；条件不满足视为并发/状态冲突。
 */
import type { MrStatus } from "@contracts/enums";
import type {
  DomainEffect,
  MembershipChange,
  MembershipChangeInput,
  MrSnapshot,
  ProjectSnapshot,
  TransitionDecision,
} from "@server/domain";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import type { OutboxOp, TransitionPatch, Transaction } from "@server/repositories";
import {
  getMr,
  publishNotificationBatch,
  transitionStatus,
  voidMrRound,
} from "@server/repositories";

import { createRoundRow } from "../mr/context";
import { CommandAbort } from "../mr/runtime";
import {
  buildCommandOutbox,
  filterMembershipEventPlans,
  materializeNotifications,
  primaryEventType,
} from "./notifications";
import { planMembershipSequence } from "./sequence";
import type { PlannedTransition } from "./sequence";
import { markBranchAbandoned } from "./store";
import type { ExecutedTransition } from "./types";

export interface TransitionPersistenceContext {
  readonly project: ProjectSnapshot;
  readonly mrs: readonly MrSnapshot[];
}

function branchIdOf(context: TransitionPersistenceContext, mrId: string): string {
  const mr = context.mrs.find((candidate) => candidate.id === mrId);
  if (mr === undefined) {
    throw new Error(`转移持久化缺少 MR 快照：${mrId}`);
  }
  return mr.branchId;
}

async function createRoundWithBaseline(
  transaction: Transaction,
  input: {
    readonly mrId: string;
    readonly roundNumber: number;
    readonly context: TransitionPersistenceContext;
    readonly mrStatus: MrStatus;
  },
): Promise<void> {
  try {
    await createRoundRow(transaction, {
      mrId: input.mrId,
      roundNumber: input.roundNumber,
      branchId: branchIdOf(input.context, input.mrId),
      project: input.context.project,
      mrStatus: input.mrStatus,
    });
  } catch (error) {
    if (error instanceof CommandAbort) {
      throw new HttpBoundaryError(
        error.code,
        error.code === ERROR_CODES.invalid_transition && error.status !== undefined
          ? { status: error.status, cause: error }
          : { cause: error },
      );
    }
    throw error;
  }
}

function patchFromDecision(decision: TransitionDecision): TransitionPatch {
  const next = decision.next;
  if (next === null) {
    throw new Error(`成员序列转移 ${decision.transition} 未产出 MR 下一状态`);
  }
  return {
    status: next.status,
    roundNumber: next.roundNumber,
    assigneeId: next.assigneeId,
    approvedBaseToken: next.approvedBaseToken,
    wasSelfReview: next.wasSelfReview,
    closeReason: next.closeReason,
  };
}

async function applyRoundEffects(
  transaction: Transaction,
  mrId: string,
  effects: readonly DomainEffect[],
  context: TransitionPersistenceContext,
  mrStatus: MrStatus,
): Promise<void> {
  for (const effect of effects) {
    if (effect.type === "void_rounds") {
      for (const roundNumber of effect.roundNumbers) {
        // 历史夹具可能未建轮次行；作废是幂等动作，影响 0 行不视为状态迁移失败。
        await voidMrRound(transaction, {
          mrId,
          roundNumber,
          voidedByEvent: effect.voidedByEvent,
        });
      }
      continue;
    }
    if (effect.type === "create_round") {
      await createRoundWithBaseline(transaction, {
        mrId,
        roundNumber: effect.roundNumber,
        context,
        mrStatus,
      });
      continue;
    }
    if (effect.type === "invalidate_notifications") {
      // 02 §6 / §10：通知失效在读取时按当前事实重算（notification-page.ts），不物化状态。
      continue;
    }
    throw new Error(`成员序列不支持副作用：${effect.type}`);
  }
}

async function applyPlannedTransition(
  transaction: Transaction,
  planned: PlannedTransition,
  context: TransitionPersistenceContext,
): Promise<ExecutedTransition> {
  const next = planned.decision.next;
  if (next === null) {
    throw new Error(`成员序列转移 ${planned.decision.transition} 缺少下一状态`);
  }
  const affected = await transitionStatus(transaction, {
    mrId: planned.mrId,
    expectedStatus: planned.expectedStatus,
    expectedRoundNumber: planned.expectedRoundNumber,
    next: patchFromDecision(planned.decision),
  });
  if (affected !== 1) {
    const current = await getMr(transaction, planned.mrId);
    throw new HttpBoundaryError(ERROR_CODES.invalid_transition, {
      status: current?.status ?? planned.expectedStatus,
      cause: { mrId: planned.mrId, transition: planned.decision.transition },
    });
  }
  await applyRoundEffects(
    transaction,
    planned.mrId,
    planned.decision.effects,
    context,
    next.status,
  );
  return {
    mrId: planned.mrId,
    transition: planned.decision.transition,
    status: next.status,
    closeReason: next.closeReason,
    roundNumber: next.roundNumber,
  };
}

export async function persistPlannedTransitions(
  transaction: Transaction,
  context: TransitionPersistenceContext,
  transitions: readonly PlannedTransition[],
): Promise<ExecutedTransition[]> {
  const applied: ExecutedTransition[] = [];
  for (const planned of transitions) {
    applied.push(await applyPlannedTransition(transaction, planned, context));
  }
  return applied;
}

/** 02 §8：领域序列产出的成员副作用（分支「作者已离开」标记）在此落库。 */
async function applyMembershipEffects(
  transaction: Transaction,
  effects: readonly DomainEffect[],
): Promise<void> {
  for (const effect of effects) {
    if (effect.type === "mark_branch_abandoned") {
      await markBranchAbandoned(transaction, { branchId: effect.branchId, abandoned: true });
      continue;
    }
    throw new Error(`成员序列不支持副作用：${effect.type}`);
  }
}

export interface PersistSequenceInput {
  readonly transaction: Transaction;
  readonly projectId: string;
  readonly actorUserId: string;
  readonly now: Date;
  readonly opId: string;
  readonly change: MembershipChange;
  readonly planInput: MembershipChangeInput;
  readonly invitationId: string | null;
  readonly outboxResourceType: string;
  readonly outboxResourceId: string;
}

export interface PersistSequenceResult {
  readonly transitions: readonly ExecutedTransition[];
  readonly notificationsInserted: number;
  readonly outboxInserted: number;
}

export async function persistMembershipSequence(
  input: PersistSequenceInput,
): Promise<PersistSequenceResult> {
  const execution = planMembershipSequence(input.planInput);
  const transitions = await persistPlannedTransitions(
    input.transaction,
    { project: input.planInput.project, mrs: input.planInput.mrs },
    execution.transitions,
  );
  await applyMembershipEffects(input.transaction, execution.sequence.effects);

  const decisionSources = execution.transitions.map((planned) => ({
    mrId: planned.mrId,
    plans: planned.decision.notifications,
  }));
  const inserts = materializeNotifications({
    projectId: input.projectId,
    invitationId: input.invitationId,
    decisionSources,
    membershipPlans: filterMembershipEventPlans(execution.sequence.notifications),
    occurredAt: input.now,
  });
  const primary = primaryEventType(inserts);
  const outboxOps: OutboxOp[] = [
    buildCommandOutbox({
      opId: input.opId,
      projectId: input.projectId,
      actorUserId: input.actorUserId,
      resourceType: input.outboxResourceType,
      resourceId: input.outboxResourceId,
      ...(primary === undefined ? {} : { eventType: primary }),
      userId: input.change.userId,
    }),
  ];
  const published = await publishNotificationBatch(input.transaction, {
    notifications: inserts,
    outbox: outboxOps,
  });
  return {
    transitions,
    notificationsInserted: published.notifications,
    outboxInserted: published.outboxInserted,
  };
}
