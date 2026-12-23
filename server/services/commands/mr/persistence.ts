/**
 * 转移决策落库：条件 UPDATE（期望状态 + 期望轮次）→ 副作用 → 影响行数检查。
 *
 * 02 §3：守卫在领域层判定，落库只执行决策；影响 0 行说明存在并发抢跑，中止并回滚。
 */
import { ErrorCodes } from "@server/domain";
import type { NextMrState, ProjectSnapshot, TransitionDecision } from "@server/domain";
import type { MrStatus } from "@contracts/enums";
import type { Transaction, TransitionPatch } from "@server/repositories";
import { transitionStatus, voidMrRound } from "@server/repositories";

import type { LockedMr } from "./context";
import { createRoundRow } from "./context";
import { CommandAbort } from "./runtime";

function toTransitionPatch(next: NextMrState): TransitionPatch {
  // 本批转移（T1–T6、T12–T16）都不改 merge_snapshot，因此不写入该列。
  return {
    status: next.status,
    roundNumber: next.roundNumber,
    assigneeId: next.assigneeId,
    approvedBaseToken: next.approvedBaseToken,
    wasSelfReview: next.wasSelfReview,
    closeReason: next.closeReason,
  };
}

interface EffectContext {
  readonly mrId: string;
  readonly branchId: string;
  readonly project: ProjectSnapshot;
  readonly mrStatus: MrStatus;
}

async function applyEffects(
  transaction: Transaction,
  context: EffectContext,
  effects: TransitionDecision["effects"],
): Promise<void> {
  for (const effect of effects) {
    switch (effect.type) {
      case "create_round":
        await createRoundRow(transaction, {
          mrId: context.mrId,
          roundNumber: effect.roundNumber,
          branchId: context.branchId,
          project: context.project,
          mrStatus: context.mrStatus,
        });
        break;
      case "void_rounds":
        for (const roundNumber of effect.roundNumbers) {
          await voidMrRound(transaction, {
            mrId: context.mrId,
            roundNumber,
            voidedByEvent: effect.voidedByEvent,
          });
        }
        break;
      case "invalidate_notifications":
        // 02 §6 通知失效按事件级谓词在读取时重算（02 §10），不写通知行，无需落库。
        break;
      default:
        throw new Error(`未支持的转移效果：${effect.type}`);
    }
  }
}

export interface ApplyTransitionInput {
  readonly transaction: Transaction;
  readonly locked: LockedMr;
  readonly decision: TransitionDecision;
  readonly project: ProjectSnapshot;
}

export async function applyTransitionDecision(input: ApplyTransitionInput): Promise<NextMrState> {
  const { transaction, locked, decision, project } = input;
  const next = decision.next;
  if (next === null) {
    throw new CommandAbort(ErrorCodes.InvalidTransition, locked.snapshot.status);
  }

  const affected = await transitionStatus(transaction, {
    mrId: locked.row.id,
    expectedStatus: locked.row.status,
    expectedRoundNumber: locked.row.roundNumber,
    next: toTransitionPatch(next),
  });
  if (affected !== 1) {
    throw new CommandAbort(ErrorCodes.InvalidTransition, locked.snapshot.status);
  }

  await applyEffects(
    transaction,
    {
      mrId: locked.row.id,
      branchId: locked.snapshot.branchId,
      project,
      mrStatus: next.status,
    },
    decision.effects,
  );
  return next;
}
