/**
 * MR 级转移的统一事务编排（T3–T6、T12–T16）。
 *
 * 顺序固定：项目行锁 → MR 行锁 → 读快照 → 领域守卫 → 条件 UPDATE → 副作用 → 通知/outbox（同事务）。
 */
import { actorOf, evaluateTransition } from "@server/domain";
import type { TransitionInput, TransitionKey, TransitionParams } from "@server/domain";
import { createLockTracker } from "@server/repositories";

import { lockMrSnapshot, lockProjectSnapshot } from "./context";
import { buildNotificationBatch, publishIfAny } from "./notify";
import { applyTransitionDecision } from "./persistence";
import {
  fail,
  mainOf,
  opIdBaseOf,
  resolveDb,
  resolveNow,
  resolvePublisher,
  success,
  withTransaction,
} from "./runtime";
import type { CommandInput, MrCommandDeps, MrCommandResult } from "./types";
import { ErrorCodes } from "@server/domain";

export interface MrTransitionOptions {
  readonly transition: TransitionKey;
  readonly action: string;
  readonly actorId: string | null;
  readonly projectId: string;
  readonly mrId: string;
  readonly input: CommandInput;
  readonly params?: TransitionParams;
  readonly deps: MrCommandDeps;
}

async function executeMrTransition(
  transaction: Parameters<Parameters<typeof withTransaction>[1]>[0],
  options: MrTransitionOptions,
  context: { readonly now: Date; readonly publisher: ReturnType<typeof resolvePublisher> },
): Promise<MrCommandResult> {
  const tracker = createLockTracker();
  const project = await lockProjectSnapshot(transaction, options.projectId, tracker);
  if (project === null) {
    return fail(ErrorCodes.NotFound);
  }
  const locked = await lockMrSnapshot(transaction, options.projectId, options.mrId, tracker);
  if (locked === null) {
    return fail(ErrorCodes.NotFound);
  }
  const transitionInput: TransitionInput = {
    project,
    mr: locked.snapshot,
    actor: actorOf(options.actorId),
    now: context.now.toISOString(),
    main: mainOf(project),
    params: options.params ?? {},
  };
  const decision = evaluateTransition(options.transition, transitionInput);
  if (!decision.allowed || decision.next === null) {
    return fail(decision.code ?? ErrorCodes.InvalidTransition, locked.snapshot.status);
  }
  const next = await applyTransitionDecision({ transaction, locked, decision, project });
  const batch = buildNotificationBatch(decision.notifications, {
    projectId: options.projectId,
    mrId: options.mrId,
    actorId: options.actorId,
    now: context.now,
    opIdBase: opIdBaseOf(options.projectId, options.mrId, options.action, options.input.opId),
  });
  await publishIfAny(transaction, context.publisher, batch);
  return success({
    projectId: options.projectId,
    mrId: options.mrId,
    status: next.status,
    roundNumber: next.roundNumber,
    assigneeId: next.assigneeId,
    approvedBaseToken: next.approvedBaseToken,
    wasSelfReview: next.wasSelfReview,
    closeReason: next.closeReason,
    collaboratorIds: locked.snapshot.collaboratorIds,
  });
}

export async function runMrTransition(options: MrTransitionOptions): Promise<MrCommandResult> {
  const db = resolveDb(options.deps);
  return withTransaction(db, (transaction) =>
    executeMrTransition(transaction, options, {
      now: resolveNow(options.deps),
      publisher: resolvePublisher(options.deps),
    }),
  );
}

export function assigneeParams(input: { readonly assigneeCandidateId?: string }): TransitionParams {
  return input.assigneeCandidateId === undefined
    ? {}
    : { assigneeCandidateId: input.assigneeCandidateId };
}
