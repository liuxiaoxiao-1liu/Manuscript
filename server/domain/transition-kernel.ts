/**
 * 转移判定内核：统一入参 / 出参契约与守卫助手。
 *
 * 规则来源：02 §3（每条转移的守卫、副作用、通知）、02 §4（成员变化顺序）、
 * 02 §11（接口职责与拒绝码）、01 §8（404 / 403 / 409 / 410 边界）。
 * 这里只产出结构化决策，不碰数据库、不拼 HTTP 信封。
 */
import type { CloseReason, ErrorCode, EventType, MrStatus, TransitionId } from "@contracts/enums";

import { buildNotificationPlans } from "./notifications";
import type { NotificationContext, NotificationPlan } from "./notifications";
import {
  ErrorCodes,
  Role,
  effectiveRoles,
  isActiveMember,
  isTerminalStatus,
  paragraphIntersection,
} from "./types";
import type {
  Actor,
  ConflictProbe,
  MainRevisionSummary,
  MergeSnapshot,
  MrSnapshot,
  ProjectSnapshot,
} from "./types";
import { decideResourceAccess } from "./visibility";

/** 22 条转移 + 两个非迁移事件（N1 / N2）。 */
export type TransitionKey = TransitionId | "N1" | "N2";

export interface TransitionParams {
  readonly assigneeCandidateId?: string;
  readonly transferTargetId?: string;
  readonly collaboratorCandidateId?: string;
  readonly expectedMainRevisionToken?: string | null;
}

export interface TransitionInput {
  readonly project: ProjectSnapshot;
  readonly mr: MrSnapshot | null;
  readonly actor: Actor;
  /** 注入时钟，ISO 8601 UTC（07 §10 确定性）。 */
  readonly now: string;
  readonly main: MainRevisionSummary;
  /** 02 §5：冲突探针由主干行锁内的复算产生。 */
  readonly conflict?: ConflictProbe | null;
  /** 同项目全部未结 MR，T21 排序与 T1/T2 的 active_mr_exists 判定需要。 */
  readonly openMrs?: readonly MrSnapshot[];
  readonly params?: TransitionParams;
}

/** MR 行的下一状态投影；`null` 表示该转移不改 MR 行（例如 T20 只转 OWNER）。 */
export interface NextMrState {
  readonly status: MrStatus;
  readonly assigneeId: string | null;
  readonly roundNumber: number;
  readonly approvedBaseToken: string | null;
  readonly wasSelfReview: boolean;
  readonly closeReason: CloseReason;
  readonly mergeSnapshot: MergeSnapshot | null;
}

export type DomainEffect =
  | { readonly type: "insert_mr"; readonly status: MrStatus; readonly roundNumber: number }
  | { readonly type: "create_round"; readonly roundNumber: number }
  | {
      readonly type: "void_rounds";
      readonly roundNumbers: readonly number[];
      readonly voidedByEvent: TransitionId;
    }
  | { readonly type: "invalidate_notifications"; readonly eventTypes: readonly EventType[] }
  | { readonly type: "write_main_revision"; readonly versionNo: number; readonly seq: number }
  | { readonly type: "mark_branch_abandoned"; readonly branchId: string }
  | { readonly type: "transfer_ownership"; readonly fromUserId: string; readonly toUserId: string }
  | { readonly type: "remove_collaborator"; readonly userId: string };

export interface TransitionDecision {
  readonly transition: TransitionKey;
  readonly allowed: boolean;
  /** 拒绝时的业务码；`not_found` 表示资源不可见（01 §8）。 */
  readonly code: ErrorCode | null;
  readonly next: NextMrState | null;
  readonly effects: readonly DomainEffect[];
  readonly notifications: readonly NotificationPlan[];
}

export const allow = (
  transition: TransitionKey,
  next: NextMrState | null,
  effects: readonly DomainEffect[] = [],
  notifications: readonly NotificationPlan[] = [],
): TransitionDecision => ({
  transition,
  allowed: true,
  code: null,
  next,
  effects,
  notifications,
});

export const deny = (
  transition: TransitionKey,
  code: ErrorCode,
  patch: {
    readonly next?: NextMrState | null;
    readonly effects?: readonly DomainEffect[];
    readonly notifications?: readonly NotificationPlan[];
  } = {},
): TransitionDecision => ({
  transition,
  allowed: false,
  code,
  next: patch.next ?? null,
  effects: patch.effects ?? [],
  notifications: patch.notifications ?? [],
});

export interface NextStatePatch {
  readonly status?: MrStatus;
  readonly assigneeId?: string | null;
  readonly roundNumber?: number;
  readonly approvedBaseToken?: string | null;
  readonly wasSelfReview?: boolean;
  readonly closeReason?: CloseReason;
  readonly mergeSnapshot?: MergeSnapshot | null;
}

/** 显式判定字段是否存在，避免 `??` 把「置空」误当成「未修改」。 */
export const nextState = (mr: MrSnapshot, patch: NextStatePatch = {}): NextMrState => ({
  status: patch.status === undefined ? mr.status : patch.status,
  assigneeId: patch.assigneeId === undefined ? mr.assigneeId : patch.assigneeId,
  roundNumber: patch.roundNumber === undefined ? mr.roundNumber : patch.roundNumber,
  approvedBaseToken:
    patch.approvedBaseToken === undefined ? mr.approvedBaseToken : patch.approvedBaseToken,
  wasSelfReview: patch.wasSelfReview === undefined ? mr.wasSelfReview : patch.wasSelfReview,
  closeReason: patch.closeReason === undefined ? mr.closeReason : patch.closeReason,
  mergeSnapshot: patch.mergeSnapshot === undefined ? mr.mergeSnapshot : patch.mergeSnapshot,
});

export const guardProjectWritable = (project: ProjectSnapshot): ErrorCode | null =>
  project.archived ? ErrorCodes.ProjectArchived : null;

/**
 * 资源可见性前置：看不见的 MR 一律 404，不允许用 403 暗示存在（01 §8）。
 * 决策固定使用 `mr_detail`，与列表裁剪共用同一矩阵。
 */
export const guardMrVisible = (input: TransitionInput): ErrorCode | null => {
  const decision = decideResourceAccess({
    project: input.project,
    actor: input.actor,
    resource: "mr_detail",
    mr: input.mr ?? null,
  });
  return decision.visible ? null : decision.code;
};

export const guardOwner = (project: ProjectSnapshot, actor: Actor): ErrorCode | null =>
  effectiveRoles(project, actor.userId).includes(Role.Owner) ? null : ErrorCodes.Forbidden;

export const guardMember = (project: ProjectSnapshot, actor: Actor): ErrorCode | null =>
  isActiveMember(project, actor.userId) ? null : ErrorCodes.Forbidden;

export const guardStatus = (mr: MrSnapshot, expected: readonly MrStatus[]): ErrorCode | null =>
  expected.includes(mr.status) ? null : ErrorCodes.InvalidTransition;

export const guardNotTerminal = (mr: MrSnapshot): ErrorCode | null =>
  isTerminalStatus(mr.status) ? ErrorCodes.InvalidTransition : null;

export const guardAssignee = (mr: MrSnapshot, actor: Actor): ErrorCode | null =>
  actor.userId !== null && mr.assigneeId === actor.userId ? null : ErrorCodes.Forbidden;

export const guardAuthor = (mr: MrSnapshot, actor: Actor): ErrorCode | null =>
  actor.userId !== null && mr.authorId === actor.userId ? null : ErrorCodes.Forbidden;

/** 02 §3 T3 / T15：候选 ≠ 发起人、∉ 协作者、是有效成员（不变量 4）。 */
export const validateAssigneeCandidate = (
  project: ProjectSnapshot,
  mr: MrSnapshot,
  candidateId: string | undefined,
): ErrorCode | null => {
  if (candidateId === undefined || candidateId === "") {
    return ErrorCodes.AssigneeInvalid;
  }
  if (!isActiveMember(project, candidateId)) {
    return ErrorCodes.AssigneeInvalid;
  }
  if (candidateId === mr.authorId) {
    return ErrorCodes.AssigneeInvalid;
  }
  if (mr.collaboratorIds.includes(candidateId)) {
    return ErrorCodes.AssigneeInvalid;
  }
  return null;
};

/** 02 §11：协作者候选必须是 AUTHOR 成员，且不是 OWNER / 发起人 / 当前 assignee，上限 3。 */
export const validateCollaboratorCandidate = (
  project: ProjectSnapshot,
  mr: MrSnapshot,
  candidateId: string | undefined,
): ErrorCode | null => {
  if (candidateId === undefined || candidateId === "") {
    return ErrorCodes.CollaboratorInvalid;
  }
  if (!isActiveMember(project, candidateId)) {
    return ErrorCodes.CollaboratorInvalid;
  }
  const roles = effectiveRoles(project, candidateId);
  if (!roles.includes(Role.Author) || roles.includes(Role.Owner)) {
    return ErrorCodes.CollaboratorInvalid;
  }
  if (candidateId === mr.authorId || candidateId === mr.assigneeId) {
    return ErrorCodes.CollaboratorInvalid;
  }
  if (mr.collaboratorIds.length >= 3) {
    return ErrorCodes.CollaboratorInvalid;
  }
  if (mr.collaboratorIds.includes(candidateId)) {
    return ErrorCodes.CollaboratorInvalid;
  }
  return null;
};

export const hasOpenMr = (mrs: readonly MrSnapshot[]): boolean =>
  mrs.some((mr) => !isTerminalStatus(mr.status));

/**
 * 02 §3 T7 / T8：返回主干与分支的段落交集。
 * 探针缺失意味着调用方没有在主干行锁内复算，返回 `null` 由转移拒绝（02 §5 ③）。
 */
export const conflictOf = (input: TransitionInput): readonly string[] | null => {
  const probe = input.conflict ?? null;
  if (probe === null) {
    return null;
  }
  return paragraphIntersection(probe.mainChangedParagraphIds, probe.branchChangedParagraphIds);
};

export const notify = (
  eventType: EventType,
  input: TransitionInput,
  overrides: Partial<Omit<NotificationContext, "project" | "actor" | "mr">> = {},
): readonly NotificationPlan[] =>
  buildNotificationPlans(eventType, {
    project: input.project,
    mr: input.mr,
    actor: input.actor,
    ...overrides,
  });
