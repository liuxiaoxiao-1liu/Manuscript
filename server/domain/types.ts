/**
 * 领域层快照与词汇表。
 *
 * 枚举值一律取自 contracts/enums.ts（见 AGENTS.md D-10：禁止手写第二份）。
 * 本文件只按契约顺序把枚举绑定到可读名字，值一致性由
 * tests/unit/domain/contract-vocabulary.test.ts 的全量比对守卫。
 */
import {
  CLOSE_REASON,
  ERROR_CODE,
  EVENT_TYPE,
  MR_STATUS,
  PROJECT_ROLE,
  THREAD_STATUS,
} from "@contracts/enums";
import type { CloseReason, MrStatus, ProjectRole } from "@contracts/enums";

const nthOf = <T extends readonly string[], I extends number>(list: T, index: I): T[I] => {
  const value: T[I] | undefined = list[index];
  if (value === undefined) {
    throw new Error(`契约枚举越界：contracts/enums 第 ${index} 项不存在`);
  }
  return value;
};

/** 01 §4：八个状态。 */
export const Status = {
  PendingAssignment: nthOf(MR_STATUS, 0),
  InReviewAwaitingReviewer: nthOf(MR_STATUS, 1),
  InReviewAwaitingAuthor: nthOf(MR_STATUS, 2),
  ApprovedPendingMerge: nthOf(MR_STATUS, 3),
  ApprovedConflicted: nthOf(MR_STATUS, 4),
  ApprovedSelf: nthOf(MR_STATUS, 5),
  Merged: nthOf(MR_STATUS, 6),
  Closed: nthOf(MR_STATUS, 7),
} as const;

/** 01 §4：关闭来源。 */
export const CloseReasons = {
  OwnerClosed: nthOf(CLOSE_REASON, 0),
  AuthorWithdrawn: nthOf(CLOSE_REASON, 1),
  SystemClosed: nthOf(CLOSE_REASON, 2),
} as const;

/** 01 §4：十七个通知事件；收件人见 02 §6。 */
export const Event = {
  MrCreated: nthOf(EVENT_TYPE, 0),
  ReviewerAssigned: nthOf(EVENT_TYPE, 1),
  AssignmentRejected: nthOf(EVENT_TYPE, 2),
  ChangesRequested: nthOf(EVENT_TYPE, 3),
  Resubmitted: nthOf(EVENT_TYPE, 4),
  Approved: nthOf(EVENT_TYPE, 5),
  ConflictDetected: nthOf(EVENT_TYPE, 6),
  Merged: nthOf(EVENT_TYPE, 7),
  ClosedByOwner: nthOf(EVENT_TYPE, 8),
  WithdrawnByAuthor: nthOf(EVENT_TYPE, 9),
  ClosedBySystem: nthOf(EVENT_TYPE, 10),
  InvitationSent: nthOf(EVENT_TYPE, 11),
  InvitationAccepted: nthOf(EVENT_TYPE, 12),
  MemberRemoved: nthOf(EVENT_TYPE, 13),
  OwnershipTransferred: nthOf(EVENT_TYPE, 14),
  CollaboratorAdded: nthOf(EVENT_TYPE, 15),
  CollaboratorRemoved: nthOf(EVENT_TYPE, 16),
} as const;

/** 01 §2：四类项目角色；值取自契约，避免与 contracts 形成第二份事实源。 */
export const Role = {
  Owner: nthOf(PROJECT_ROLE, 0),
  Author: nthOf(PROJECT_ROLE, 1),
  Reviewer: nthOf(PROJECT_ROLE, 2),
  Reader: nthOf(PROJECT_ROLE, 3),
} as const;

/** 02 §2：讨论串状态集合。 */
export const ThreadState = {
  Open: nthOf(THREAD_STATUS, 0),
  Resolved: nthOf(THREAD_STATUS, 1),
} as const;

/** 01 §8：业务码全表。后四个属于认证与限流，由 server/http 返回，领域层不使用。 */
export const ErrorCodes = {
  NotFound: nthOf(ERROR_CODE, 0),
  Forbidden: nthOf(ERROR_CODE, 1),
  MissingRevision: nthOf(ERROR_CODE, 2),
  MainAdvanced: nthOf(ERROR_CODE, 3),
  ConflictDetected: nthOf(ERROR_CODE, 4),
  SelfReviewNoLongerValid: nthOf(ERROR_CODE, 5),
  AssigneeInvalid: nthOf(ERROR_CODE, 6),
  InviteRoleInvalid: nthOf(ERROR_CODE, 7),
  PageSizeExceeded: nthOf(ERROR_CODE, 8),
  InvalidCursor: nthOf(ERROR_CODE, 9),
  InviteInvalid: nthOf(ERROR_CODE, 10),
  ProjectArchived: nthOf(ERROR_CODE, 11),
  InvalidTransition: nthOf(ERROR_CODE, 12),
  TransferTargetInvalid: nthOf(ERROR_CODE, 13),
  ActiveMrExists: nthOf(ERROR_CODE, 14),
  CollaboratorInvalid: nthOf(ERROR_CODE, 15),
  InvalidRequest: nthOf(ERROR_CODE, 16),
  Unauthenticated: nthOf(ERROR_CODE, 17),
  InvalidCredentials: nthOf(ERROR_CODE, 18),
  RateLimited: nthOf(ERROR_CODE, 19),
} as const;

export const TERMINAL_STATUSES: readonly MrStatus[] = [Status.Merged, Status.Closed];

/** 01 §5：出现在矩阵里的十九条资源。 */
export const RESOURCE_KINDS = [
  "project_basic_info",
  "public_main",
  "main_paragraph_snapshot",
  "main_version_history",
  "branch_list",
  "branch_content",
  "commit_history",
  "mr_list",
  "mr_detail",
  "inline_comment",
  "mr_level_comment",
  "thread_status",
  "review_round",
  "conflict_panel",
  "member_list",
  "project_role_assignment",
  "pending_invitation_sent",
  "invitation_token",
  "project_search",
] as const;

export type ResourceKind = (typeof RESOURCE_KINDS)[number];

export const isTerminalStatus = (status: MrStatus): boolean => TERMINAL_STATUSES.includes(status);

/** 01 §4：派生字段 `self_review` 恒等于 `status == approved_self`，不单独持久化。 */
export const isSelfReview = (mr: Pick<MrSnapshot, "status">): boolean =>
  mr.status === Status.ApprovedSelf;

/** 01 §3：权限求值身份。 */
export interface Actor {
  /** null 表示未登录；已登录非成员与未登录通过项目快照区分。 */
  readonly userId: string | null;
}

export const ANONYMOUS: Actor = { userId: null };

export const actorOf = (userId: string | null): Actor => ({ userId });

export interface ProjectMember {
  readonly userId: string;
  /** 同一用户可在同一项目持有多角色，01 §2。 */
  readonly roles: readonly ProjectRole[];
  readonly joinedAt: string;
}

/**
 * 项目快照。`members` 只含有效成员（01 §5.2「成员列表只含有效成员」），
 * 已移除成员不在其中，因此其有效角色为空集，落到「已登录非成员」列。
 */
export interface ProjectSnapshot {
  readonly projectId: string;
  readonly slug: string;
  readonly archived: boolean;
  readonly members: readonly ProjectMember[];
  readonly mainRevisionSeq: number;
  readonly mainRevisionToken: string;
}

export interface MergeSnapshot {
  readonly versionNo: number;
  readonly mainRevisionSeq: number;
  readonly mainRevisionToken: string;
  readonly mergedAt: string;
  readonly paragraphIds: readonly string[];
}

export interface MrSnapshot {
  readonly id: string;
  readonly projectId: string;
  readonly authorId: string;
  /** 02 §2：`in_review_awaiting_reviewer` 时非空，见不变量 1。 */
  readonly assigneeId: string | null;
  /** 02 §2：MR 级协作关系，不是项目角色，上限 3。 */
  readonly collaboratorIds: readonly string[];
  readonly branchId: string;
  readonly branchOwnerId: string;
  readonly branchAbandoned: boolean;
  readonly status: MrStatus;
  readonly roundNumber: number;
  /** 01 §7：冲突判定的唯一基准，02 §5。 */
  readonly approvedBaseToken: string | null;
  /** 01 §4：自审历史标记，`self_review` 本身是派生字段。 */
  readonly wasSelfReview: boolean;
  readonly closeReason: CloseReason;
  readonly mergeSnapshot: MergeSnapshot | null;
  /** ISO 8601 UTC；T21 排序依赖它（02 §3）。 */
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BranchSnapshot {
  readonly id: string;
  readonly projectId: string;
  readonly ownerId: string;
  /** 02 §8：所有者离开后置标记，重新加入后清除。 */
  readonly abandoned: boolean;
  readonly headCommitSeq: number;
}

/** 02 §9 / 01 §7：主干版本三个标识不可混用。 */
export interface MainRevisionSummary {
  readonly seq: number;
  readonly token: string;
  readonly versionNo: number;
}

/**
 * 冲突探针：`baseToken` 必须是本轮评审的基准（02 §5「冲突基准是 approved_base_token」），
 * 由 repository 取主干行锁后计算，领域层只做集合交集。
 */
export interface ConflictProbe {
  readonly baseToken: string;
  readonly mainToken: string;
  readonly mainChangedParagraphIds: readonly string[];
  readonly branchChangedParagraphIds: readonly string[];
}

export interface CommentContext {
  readonly commentId: string;
  readonly mrId: string;
  readonly paragraphId: string | null;
  readonly threadId: string | null;
  readonly authorId: string;
  readonly roundNumber: number;
}

/** 01 §6：五条不变量的编号。 */
export type InvariantId = 1 | 2 | 3 | 4 | 5;

export interface InvariantViolation {
  readonly invariant: InvariantId;
  readonly mrId: string | null;
  readonly detail: string;
}

export const memberCount = (project: ProjectSnapshot): number => project.members.length;

export const findMember = (
  project: ProjectSnapshot,
  userId: string | null,
): ProjectMember | undefined => {
  if (userId === null) {
    return undefined;
  }
  return project.members.find((member) => member.userId === userId);
};

export const isActiveMember = (project: ProjectSnapshot, userId: string | null): boolean =>
  findMember(project, userId) !== undefined;

/** 01 §3 单人特例：成员数为 1 时唯一成员按 OWNER + AUTHOR 求值。 */
export const soleMemberId = (project: ProjectSnapshot): string | null =>
  project.members.length === 1 ? (project.members[0]?.userId ?? null) : null;

export const isSingleMemberProject = (project: ProjectSnapshot): boolean =>
  soleMemberId(project) !== null;

/**
 * 有效角色并集。01 §2 规定读者不是角色而是「无角色」，因此存储里的 READER
 * 不产生任何权限；已移除成员不在快照里，返回空集。
 */
export const effectiveRoles = (
  project: ProjectSnapshot,
  userId: string | null,
): readonly ProjectRole[] => {
  const member = findMember(project, userId);
  if (!member) {
    return [];
  }
  if (isSingleMemberProject(project)) {
    return [Role.Owner, Role.Author];
  }
  return member.roles.filter((role) => role !== Role.Reader);
};

export const hasEffectiveRole = (
  project: ProjectSnapshot,
  userId: string | null,
  role: ProjectRole,
): boolean => effectiveRoles(project, userId).includes(role);

export const isProjectOwner = (project: ProjectSnapshot, userId: string | null): boolean =>
  hasEffectiveRole(project, userId, Role.Owner);

export const isMrAuthor = (mr: MrSnapshot, userId: string | null): boolean =>
  userId !== null && mr.authorId === userId;

export const isMrAssignee = (mr: MrSnapshot, userId: string | null): boolean =>
  userId !== null && mr.assigneeId === userId;

export const isMrCollaborator = (mr: MrSnapshot, userId: string | null): boolean =>
  userId !== null && mr.collaboratorIds.includes(userId);

export const ownsBranch = (mr: MrSnapshot, userId: string | null): boolean =>
  userId !== null && mr.branchOwnerId === userId;

/** 02 §3：T7 / T8 的段落交集判定，唯一实现。 */
export const paragraphIntersection = (
  mainChanged: readonly string[],
  branchChanged: readonly string[],
): readonly string[] => {
  const branch = new Set(branchChanged);
  return mainChanged.filter((paragraphId) => branch.has(paragraphId));
};
