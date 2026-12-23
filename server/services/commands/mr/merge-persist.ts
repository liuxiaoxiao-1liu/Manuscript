/**
 * 合并链路的落库原语：结果序列化、状态修正、通知批次与幂等占位释放。
 *
 * 所有写入都要求调用方传入同一个事务（02 §6「通知与 outbox 同事务」、07 §8.2）。
 */
import { and, eq } from "drizzle-orm";

import { mergeIdempotency } from "@db/schema";
import type { TransitionId } from "@contracts/enums";
import { Status } from "@server/domain";
import type {
  MergeResult,
  MergeSnapshot,
  MergeStateChange,
  NotificationPlan,
  ProjectSnapshot,
} from "@server/domain";
import type { MrStatus } from "@contracts/enums";
import type { Transaction } from "@server/repositories";
import { transitionStatus, voidMrRound } from "@server/repositories";

import { createRoundRow } from "./context";
import { buildNotificationBatch, publishIfAny } from "./notify";
import { opIdBaseOf } from "./runtime";
import type { NotificationPublisher } from "./types";

export const T16A_EVENT: TransitionId = "T16a";

export function mergeSnapshotToJson(snapshot: MergeSnapshot): Record<string, unknown> {
  return {
    versionNo: snapshot.versionNo,
    mainRevisionSeq: snapshot.mainRevisionSeq,
    mainRevisionToken: snapshot.mainRevisionToken,
    mergedAt: snapshot.mergedAt,
    paragraphIds: [...snapshot.paragraphIds],
  };
}

export function serializeMergeResult(result: MergeResult): Record<string, unknown> {
  return {
    status: result.status,
    versionNo: result.versionNo,
    mainRevisionToken: result.mainRevisionToken,
    mergeSnapshot: mergeSnapshotToJson(result.mergeSnapshot),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parseSnapshot(value: unknown): MergeSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }
  const { versionNo, mainRevisionSeq, mainRevisionToken, mergedAt, paragraphIds } = value;
  if (
    typeof versionNo !== "number" ||
    typeof mainRevisionSeq !== "number" ||
    typeof mainRevisionToken !== "string" ||
    typeof mergedAt !== "string" ||
    !Array.isArray(paragraphIds) ||
    !paragraphIds.every((item) => typeof item === "string")
  ) {
    return null;
  }
  return {
    versionNo,
    mainRevisionSeq,
    mainRevisionToken,
    mergedAt,
    paragraphIds: [...(paragraphIds as string[])],
  };
}

export function parseMergeResult(value: unknown): MergeResult | null {
  if (!isRecord(value)) {
    return null;
  }
  const status = value.status;
  const versionNo =
    typeof value.versionNo === "number"
      ? value.versionNo
      : typeof value.version_no === "number"
        ? value.version_no
        : null;
  const token =
    typeof value.mainRevisionToken === "string"
      ? value.mainRevisionToken
      : typeof value.main_revision_token === "string"
        ? value.main_revision_token
        : null;
  const snapshot = parseSnapshot(value.mergeSnapshot ?? value.merge_snapshot);
  if (status !== Status.Merged || versionNo === null || token === null || snapshot === null) {
    return null;
  }
  return {
    status: Status.Merged,
    versionNo,
    mainRevisionToken: token,
    mergeSnapshot: snapshot,
  };
}

export interface PersistStateChangeInput {
  readonly transaction: Transaction;
  readonly mrId: string;
  readonly expectedStatus: MrStatus;
  readonly expectedRoundNumber: number;
  readonly state: MergeStateChange;
  readonly branchId: string;
  readonly project: ProjectSnapshot;
}

/** 02 §5 ③ 的 T8 / T16a 状态修正：条件 UPDATE 后按转移副作用补轮次。 */
export async function persistMergeStateChange(input: PersistStateChangeInput): Promise<number> {
  const { transaction, state } = input;
  const affected = await transitionStatus(transaction, {
    mrId: input.mrId,
    expectedStatus: input.expectedStatus,
    expectedRoundNumber: input.expectedRoundNumber,
    next: {
      status: state.status,
      roundNumber: state.roundNumber,
      approvedBaseToken: state.approvedBaseToken,
      wasSelfReview: state.wasSelfReview,
    },
  });
  if (affected !== 1) {
    return affected;
  }
  if (state.transition === T16A_EVENT) {
    await voidMrRound(transaction, {
      mrId: input.mrId,
      roundNumber: input.expectedRoundNumber,
      voidedByEvent: T16A_EVENT,
    });
    await createRoundRow(transaction, {
      mrId: input.mrId,
      roundNumber: state.roundNumber,
      branchId: input.branchId,
      project: input.project,
      mrStatus: state.status,
    });
  }
  return affected;
}

export async function releaseMergeIdempotencyClaim(
  transaction: Transaction,
  key: { readonly mrId: string; readonly clientRequestId: string },
): Promise<void> {
  await transaction
    .delete(mergeIdempotency)
    .where(
      and(
        eq(mergeIdempotency.mrId, key.mrId),
        eq(mergeIdempotency.clientRequestId, key.clientRequestId),
      ),
    );
}

export interface PublishMergePlansInput {
  readonly transaction: Transaction;
  readonly publisher: NotificationPublisher;
  readonly plans: readonly NotificationPlan[];
  readonly projectId: string;
  readonly mrId: string;
  readonly actorId: string | null;
  readonly now: Date;
  readonly action: string;
  readonly opId?: string | undefined;
}

export async function publishMergePlans(input: PublishMergePlansInput): Promise<void> {
  const batch = buildNotificationBatch(input.plans, {
    projectId: input.projectId,
    mrId: input.mrId,
    actorId: input.actorId,
    now: input.now,
    opIdBase: opIdBaseOf(input.projectId, input.mrId, input.action, input.opId),
  });
  await publishIfAny(input.transaction, input.publisher, batch);
}
