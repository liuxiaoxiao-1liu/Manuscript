/**
 * 合并链路（02 §5）：四步判定，顺序不可调。
 *
 * 本模块不接数据库：锚点、token、条件 UPDATE 的影响行数、幂等记录都由调用方
 * 在事务内取好后传入，返回结构化决策。
 */
import type { ErrorCode, MrStatus, TransitionId } from "@contracts/enums";

import { buildNotificationPlans } from "./notifications";
import type { NotificationPlan } from "./notifications";
import { ErrorCodes, Event, Role, Status, effectiveRoles, paragraphIntersection } from "./types";
import type {
  Actor,
  ConflictProbe,
  MainRevisionSummary,
  MergeSnapshot,
  MrSnapshot,
  ProjectSnapshot,
} from "./types";
import { decideResourceAccess, hasSelfReviewEligibility } from "./visibility";

/**
 * 锁序按 02 §5：项目行 → MR 行 → 主干行；repository 取锁按此数组顺序，禁止反向取锁（07 §8.2）。
 */
export const MERGE_LOCK_ORDER = ["project", "merge_request", "main_revision"] as const;

/** 02 §5 ④：条件 UPDATE 影响 0 行时回到 ②，最多重试一次。 */
export const MAX_MERGE_RETRIES = 1;

export interface MergeResult {
  readonly status: MrStatus;
  readonly versionNo: number;
  readonly mainRevisionToken: string;
  readonly mergeSnapshot: MergeSnapshot;
}

export interface MergeReplayRecord {
  readonly clientRequestId: string;
  readonly result: MergeResult;
}

export interface MergeInput {
  readonly project: ProjectSnapshot;
  readonly mr: MrSnapshot;
  readonly actor: Actor;
  /** 注入时钟，ISO 8601 UTC。 */
  readonly now: string;
  /** 01 §8：缺失返回 400 `missing_revision`。 */
  readonly expectedMainRevisionToken: string | null;
  /** 幂等键 `(mr_id, client_request_id)`，02 §5 ①。 */
  readonly clientRequestId: string;
  readonly main: MainRevisionSummary;
  /** 02 §5 ③：主干行锁内复算的段落交集。 */
  readonly conflict: ConflictProbe;
  /** 合并成功时分配的新 token，由调用方在事务内用 CSPRNG 生成。 */
  readonly nextMainRevisionToken: string;
  readonly replay: MergeReplayRecord | null;
  /** 0 表示首次尝试。 */
  readonly attempt: number;
  /** 合并条件 UPDATE 的影响行数；null 表示尚未执行。 */
  readonly conditionalUpdateAffectedRows: number | null;
}

/** 02 §5 ② / ③ 派生出的状态修正（T8 或 T16a）。 */
export interface MergeStateChange {
  readonly transition: TransitionId;
  readonly status: MrStatus;
  readonly roundNumber: number;
  readonly approvedBaseToken: string | null;
  readonly wasSelfReview: boolean;
  readonly notifications: readonly NotificationPlan[];
}

export type MergeStep = "permission" | "idempotency" | "state" | "anchor" | "conditional_update";

export type MergeDecision =
  | {
      readonly outcome: "replayed";
      readonly step: "idempotency" | "state";
      readonly result: MergeResult;
    }
  | {
      readonly outcome: "completed";
      readonly step: "anchor";
      readonly transition: TransitionId;
      readonly result: MergeResult;
      readonly notifications: readonly NotificationPlan[];
    }
  | { readonly outcome: "retry"; readonly step: "conditional_update"; readonly nextAttempt: number }
  | {
      readonly outcome: "rejected";
      readonly step: MergeStep;
      readonly code: ErrorCode;
      readonly state: MergeStateChange | null;
    };

const rejected = (
  step: MergeStep,
  code: ErrorCode,
  state: MergeStateChange | null,
): MergeDecision => ({ outcome: "rejected", step, code, state });

const resultFromSnapshot = (mr: MrSnapshot): MergeResult | null => {
  const snapshot = mr.mergeSnapshot;
  if (snapshot === null) {
    return null;
  }
  return {
    status: Status.Merged,
    versionNo: snapshot.versionNo,
    mainRevisionToken: snapshot.mainRevisionToken,
    mergeSnapshot: snapshot,
  };
};

const selfReviewNotifications = (input: MergeInput): readonly NotificationPlan[] =>
  buildNotificationPlans(Event.MrCreated, {
    project: input.project,
    mr: input.mr,
    actor: input.actor,
    excludeUserIds: input.actor.userId === null ? [] : [input.actor.userId],
  });

/** 02 §5 ③：锚点与主干一致时才用客户端 token 做 CAS。 */
const mergeApproved = (input: MergeInput, isSelfReview: boolean): MergeDecision => {
  const versionNo = input.main.versionNo + 1;
  const seq = input.main.seq + 1;
  const mergeSnapshot: MergeSnapshot = {
    versionNo,
    mainRevisionSeq: seq,
    mainRevisionToken: input.nextMainRevisionToken,
    mergedAt: input.now,
    paragraphIds: input.conflict.branchChangedParagraphIds,
  };
  return {
    outcome: "completed",
    step: "anchor",
    transition: isSelfReview ? "T11" : "T10",
    result: {
      status: Status.Merged,
      versionNo,
      mainRevisionToken: input.nextMainRevisionToken,
      mergeSnapshot,
    },
    notifications: isSelfReview
      ? []
      : buildNotificationPlans(Event.Merged, {
          project: input.project,
          mr: input.mr,
          actor: input.actor,
        }),
  };
};

function checkMergeAccess(input: MergeInput): MergeDecision | null {
  const { project, mr, actor } = input;
  // 权限前置：不可见 404，可见但非主编 403（01 §8），归档 410（02 §8）。
  const access = decideResourceAccess({ project, actor, resource: "mr_detail", mr });
  if (!access.visible) {
    return rejected("permission", access.code, null);
  }
  if (project.archived) {
    return rejected("permission", ErrorCodes.ProjectArchived, null);
  }
  if (!effectiveRoles(project, actor.userId).includes(Role.Owner)) {
    return rejected("permission", ErrorCodes.Forbidden, null);
  }
  return null;
}

function checkReplayAndState(input: MergeInput): MergeDecision | null {
  const { mr } = input;
  // ① 幂等记录命中：原样返回首次结果。
  if (input.replay !== null && input.replay.clientRequestId === input.clientRequestId) {
    return { outcome: "replayed", step: "idempotency", result: input.replay.result };
  }
  // ② 复检 MR 状态。
  if (mr.status === Status.Merged) {
    const result = resultFromSnapshot(mr);
    return result === null
      ? rejected("state", ErrorCodes.InvalidTransition, null)
      : { outcome: "replayed", step: "state", result };
  }
  if (
    mr.status === Status.Closed ||
    (mr.status !== Status.ApprovedPendingMerge && mr.status !== Status.ApprovedSelf) ||
    mr.approvedBaseToken === null
  ) {
    return rejected("state", ErrorCodes.InvalidTransition, null);
  }
  if (mr.status === Status.ApprovedSelf && !hasSelfReviewEligibility(input.project, mr)) {
    return rejected("state", ErrorCodes.SelfReviewNoLongerValid, {
      transition: "T16a",
      status: Status.PendingAssignment,
      roundNumber: mr.roundNumber + 1,
      approvedBaseToken: null,
      wasSelfReview: true,
      notifications: selfReviewNotifications(input),
    });
  }
  return null;
}

function resolveMergeAnchor(input: MergeInput): MergeDecision | null {
  const { project, mr } = input;
  if (input.expectedMainRevisionToken === null) {
    return rejected("anchor", ErrorCodes.MissingRevision, null);
  }
  if (mr.approvedBaseToken === null || mr.approvedBaseToken !== input.main.token) {
    const intersection = paragraphIntersection(
      input.conflict.mainChangedParagraphIds,
      input.conflict.branchChangedParagraphIds,
    );
    if (intersection.length > 0) {
      return rejected("anchor", ErrorCodes.ConflictDetected, {
        transition: "T8",
        status: Status.ApprovedConflicted,
        roundNumber: mr.roundNumber,
        approvedBaseToken: mr.approvedBaseToken,
        wasSelfReview: mr.wasSelfReview,
        notifications: buildNotificationPlans(Event.ConflictDetected, {
          project,
          mr,
          actor: input.actor,
        }),
      });
    }
    return rejected("anchor", ErrorCodes.MainAdvanced, {
      transition: "T8",
      status: mr.status,
      roundNumber: mr.roundNumber,
      approvedBaseToken: input.main.token,
      wasSelfReview: mr.wasSelfReview,
      notifications: [],
    });
  }
  // 客户端 token 只做乐观锁；不匹配时不重算冲突（主干自通过后未变）。
  if (input.expectedMainRevisionToken !== input.main.token) {
    return rejected("anchor", ErrorCodes.MainAdvanced, null);
  }
  return null;
}

export const planMerge = (input: MergeInput): MergeDecision => {
  const accessFailure = checkMergeAccess(input);
  if (accessFailure !== null) {
    return accessFailure;
  }
  const stateFailure = checkReplayAndState(input);
  if (stateFailure !== null) {
    return stateFailure;
  }
  const anchorFailure = resolveMergeAnchor(input);
  if (anchorFailure !== null) {
    return anchorFailure;
  }
  // ④ 条件 UPDATE 影响 0 行：回 ②，最多重试一次。
  if (input.conditionalUpdateAffectedRows === 0) {
    if (input.attempt < MAX_MERGE_RETRIES) {
      return { outcome: "retry", step: "conditional_update", nextAttempt: input.attempt + 1 };
    }
    return rejected("conditional_update", ErrorCodes.InvalidTransition, null);
  }
  return mergeApproved(input, input.mr.status === Status.ApprovedSelf);
};
