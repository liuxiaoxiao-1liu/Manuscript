/**
 * 合并命令运行时：上下文、中止/重试信号、失败结果与成功响应构造。
 *
 * 事务内的重试与中止通过抛出信号回滚整个事务（含幂等占位），由 mergeMr 统一转为结果。
 */
import type { ErrorCode, MrStatus } from "@contracts/enums";
import { ErrorCodes, MAX_MERGE_RETRIES, Status } from "@server/domain";
import type {
  ConflictProbe,
  MergeResult,
  MergeSnapshot,
  MergeStateChange,
  ProjectSnapshot,
} from "@server/domain";
import type { Transaction } from "@server/repositories";
import { settleMergeIdempotency } from "@server/repositories";

import { serializeMergeResult } from "./merge-persist";
import type { MergeMrFailure, MergeMrInput, MergeMrSuccess } from "./merge-types";
import { resolveDb, resolveNewId, resolveNow, resolvePublisher } from "./runtime";
import type { MrCommandDeps, NotificationPublisher } from "./types";

export interface MergeRunContext {
  readonly db: ReturnType<typeof resolveDb>;
  readonly now: Date;
  readonly newId: (prefix: string) => string;
  readonly publisher: NotificationPublisher;
  readonly actorId: string | null;
  readonly projectId: string;
  readonly mrId: string;
  readonly expectedToken: string | null;
  readonly clientRequestId: string;
  readonly opId?: string | undefined;
}

export class MergeRetrySignal extends Error {
  constructor(readonly status?: MrStatus) {
    super("merge retry");
    this.name = "MergeRetrySignal";
  }
}

export class MergeFailureSignal extends Error {
  readonly failure: MergeMrFailure;

  constructor(failure: MergeMrFailure) {
    super(`merge aborted: ${failure.code}`);
    this.name = "MergeFailureSignal";
    this.failure = failure;
  }
}

/** 01 §7：`status` 仅 `invalid_transition` 允许携带，其它业务码一律丢弃该字段。 */
export const failure = (code: ErrorCode, status?: MrStatus): MergeMrFailure => {
  if (code === ErrorCodes.InvalidTransition && status !== undefined) {
    return { ok: false, code, status };
  }
  return { ok: false, code };
};

export const failureWithToken = (code: ErrorCode, token: string): MergeMrFailure => ({
  ok: false,
  code,
  current_main_revision_token: token,
});

export function failureFromCode(
  code: ErrorCode,
  state: MergeStateChange | null,
  project: ProjectSnapshot,
  status?: MrStatus,
): MergeMrFailure {
  if (code !== ErrorCodes.MainAdvanced) {
    return failure(code, status);
  }
  return failureWithToken(code, state?.approvedBaseToken ?? project.mainRevisionToken);
}

export function retryOrInvalid(attempt: number, status?: MrStatus): Error {
  return attempt < MAX_MERGE_RETRIES
    ? new MergeRetrySignal(status)
    : new MergeFailureSignal(failure(ErrorCodes.InvalidTransition, status));
}

export function toSuccess(context: MergeRunContext, result: MergeResult): MergeMrSuccess {
  return {
    ok: true,
    projectId: context.projectId,
    mrId: context.mrId,
    status: result.status,
    version_no: result.versionNo,
    main_revision_token: result.mainRevisionToken,
    merge_snapshot: result.mergeSnapshot,
  };
}

export function emptyProbe(mainToken: string): ConflictProbe {
  return {
    baseToken: "",
    mainToken,
    mainChangedParagraphIds: [],
    branchChangedParagraphIds: [],
  };
}

export function resultFromSnapshot(snapshot: MergeSnapshot | null): MergeResult | null {
  if (snapshot === null) {
    return null;
  }
  return {
    status: Status.Merged,
    versionNo: snapshot.versionNo,
    mainRevisionToken: snapshot.mainRevisionToken,
    mergeSnapshot: snapshot,
  };
}

export async function settleClaim(
  transaction: Transaction,
  context: MergeRunContext,
  result: MergeResult,
): Promise<void> {
  const settled = await settleMergeIdempotency(transaction, {
    mrId: context.mrId,
    clientRequestId: context.clientRequestId,
    result: serializeMergeResult(result),
  });
  if (settled !== 1) {
    throw new Error("合并幂等记录落定失败");
  }
}

export function buildContext(
  actorId: string | null,
  projectId: string,
  mrId: string,
  input: MergeMrInput,
  clientRequestId: string,
  deps: MrCommandDeps,
): MergeRunContext {
  return {
    db: resolveDb(deps),
    now: resolveNow(deps),
    newId: resolveNewId(deps),
    publisher: resolvePublisher(deps),
    actorId,
    projectId,
    mrId,
    expectedToken: input.expectedMainRevisionToken ?? null,
    clientRequestId,
    opId: input.opId,
  };
}
