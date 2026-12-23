/**
 * 可下推到 SQL 的可见集合谓词，以及 01 §5.1 跨项目三视图、§5.2 成员关系状态。
 *
 * 02 §10 要求「可见集合作为查询条件下推，不允许内存过滤」，因此这里只输出
 * 结构化作用域描述，由 repository 翻译成 WHERE 条件。
 */
import { Role, effectiveRoles, isActiveMember } from "./types";
import type { Actor, MrSnapshot, ProjectSnapshot } from "./types";

export type MrRelation = "author" | "assignee" | "collaborator";

export type MrVisibilityScope =
  | { readonly kind: "all" }
  | { readonly kind: "none" }
  | {
      readonly kind: "relations";
      readonly userId: string;
      readonly relations: readonly MrRelation[];
    };

/**
 * MR 级可见集合，供 repository 直接下推：
 * `mr.author_id = $1 OR mr.assignee_id = $1 OR EXISTS(mr_collaborator ...)`。
 * 01 §5：作者看「自己发起的 + 协作的」，审稿人看「仅被指派的」，主编看全部。
 */
export const mrVisibilityScope = (project: ProjectSnapshot, actor: Actor): MrVisibilityScope => {
  const userId = actor.userId;
  if (userId === null) {
    return { kind: "none" };
  }
  const roles = effectiveRoles(project, userId);
  if (roles.length === 0) {
    return { kind: "none" };
  }
  if (roles.includes(Role.Owner)) {
    return { kind: "all" };
  }
  const relations: MrRelation[] = [];
  if (roles.includes(Role.Author)) {
    relations.push("author", "collaborator");
  }
  if (roles.includes(Role.Reviewer)) {
    relations.push("assignee");
  }
  if (relations.length === 0) {
    return { kind: "none" };
  }
  return { kind: "relations", userId, relations };
};

export type BranchRelation = "owner" | "collaborator" | "assignee";

export type BranchVisibilityScope =
  | { readonly kind: "all" }
  | { readonly kind: "none" }
  | {
      readonly kind: "relations";
      readonly userId: string;
      readonly relations: readonly BranchRelation[];
    };

/** 分支列表 / 提交历史的下推作用域（01 §5 第 5、7 行）。 */
export const branchVisibilityScope = (
  project: ProjectSnapshot,
  actor: Actor,
): BranchVisibilityScope => {
  const userId = actor.userId;
  if (userId === null) {
    return { kind: "none" };
  }
  const roles = effectiveRoles(project, userId);
  if (roles.length === 0) {
    return { kind: "none" };
  }
  if (roles.includes(Role.Owner)) {
    return { kind: "all" };
  }
  const relations: BranchRelation[] = [];
  if (roles.includes(Role.Author)) {
    relations.push("owner", "collaborator");
  }
  if (roles.includes(Role.Reviewer)) {
    relations.push("assignee");
  }
  if (relations.length === 0) {
    return { kind: "none" };
  }
  return { kind: "relations", userId, relations };
};

/** 评论、讨论串、轮次与增量都跟随 MR 可见集合（01 §5 第 10–13 行）。 */
export const commentVisibilityScope = mrVisibilityScope;
export const roundVisibilityScope = mrVisibilityScope;
export const threadVisibilityScope = mrVisibilityScope;

export type ConflictPanelScope =
  | { readonly kind: "all" }
  | { readonly kind: "authored"; readonly userId: string }
  | { readonly kind: "none" };

/**
 * 冲突面板双视图（01 §5 第 14 行、02 §9）：主编全量，发起人受限版，
 * 协作者与审稿人不可见（05 §5.1）。
 */
export const conflictPanelScope = (project: ProjectSnapshot, actor: Actor): ConflictPanelScope => {
  const userId = actor.userId;
  if (userId === null) {
    return { kind: "none" };
  }
  const roles = effectiveRoles(project, userId);
  if (roles.includes(Role.Owner)) {
    return { kind: "all" };
  }
  if (roles.includes(Role.Author)) {
    return { kind: "authored", userId };
  }
  return { kind: "none" };
};

export type RoleAssignmentScope =
  | { readonly kind: "all" }
  | { readonly kind: "user_set"; readonly userIds: readonly string[] }
  | { readonly kind: "none" };

const ownersOf = (project: ProjectSnapshot): readonly string[] =>
  project.members
    .filter((member) => effectiveRoles(project, member.userId).includes(Role.Owner))
    .map((member) => member.userId);

/**
 * 项目角色归属的可见范围（01 §5 第 16 行）：
 * 主编全部；发起人看「自己 MR 上的审稿人 + 主编」；审稿人看「主编 + 发起人 + 自己」。
 */
export const roleAssignmentScope = (
  project: ProjectSnapshot,
  mr: MrSnapshot,
  actor: Actor,
): RoleAssignmentScope => {
  const userId = actor.userId;
  if (userId === null) {
    return { kind: "none" };
  }
  if (effectiveRoles(project, userId).includes(Role.Owner)) {
    return { kind: "all" };
  }
  const owners = ownersOf(project);
  if (mr.authorId === userId) {
    const assignee = mr.assigneeId === null ? [] : [mr.assigneeId];
    return { kind: "user_set", userIds: [...new Set([...owners, ...assignee])].sort() };
  }
  if (mr.assigneeId === userId) {
    return { kind: "user_set", userIds: [...new Set([...owners, mr.authorId, userId])].sort() };
  }
  return { kind: "none" };
};

export type MemberListScope = { readonly kind: "all" } | { readonly kind: "none" };

/** 成员列表只含有效成员，只对主编开放（01 §5 第 15 行、02 §9 第 9 条）。 */
export const memberListScope = (project: ProjectSnapshot, actor: Actor): MemberListScope =>
  effectiveRoles(project, actor.userId).includes(Role.Owner) ? { kind: "all" } : { kind: "none" };

export type InvitationScope = { readonly kind: "all" } | { readonly kind: "none" };

export const sentInvitationScope = (project: ProjectSnapshot, actor: Actor): InvitationScope =>
  effectiveRoles(project, actor.userId).includes(Role.Owner) ? { kind: "all" } : { kind: "none" };

export type InboxScope =
  { readonly kind: "user"; readonly userId: string } | { readonly kind: "none" };

/** 01 §5.1：收到的邀请与站内通知以登录用户为界，未登录无此视图。 */
export const receivedInvitationScope = (actor: Actor): InboxScope =>
  actor.userId === null ? { kind: "none" } : { kind: "user", userId: actor.userId };

export const notificationInboxScope = receivedInvitationScope;

export interface MyProjectEntry {
  readonly projectId: string;
  readonly slug: string;
  readonly roles: readonly string[];
  readonly archived: boolean;
  /** 01 §5.1：归档项目在「我的项目」显示为只读条目。 */
  readonly readOnly: boolean;
}

/** 01 §5.1「我的项目」：自己参与的全部项目 + 各自角色；未登录无此视图。 */
export const myProjectsView = (
  projects: readonly ProjectSnapshot[],
  actor: Actor,
): readonly MyProjectEntry[] => {
  if (actor.userId === null) {
    return [];
  }
  return projects
    .filter((project) => isActiveMember(project, actor.userId))
    .map((project) => ({
      projectId: project.projectId,
      slug: project.slug,
      roles: [...effectiveRoles(project, actor.userId)],
      archived: project.archived,
      readOnly: project.archived,
    }));
};

export type MembershipRelationState =
  "active" | "pending_invitation" | "removed" | "invitation_settled";

export type MembershipViewer = "self" | "owner" | "member" | "outsider";

export type MembershipVisibility =
  | "by_role"
  | "member_listed"
  | "invitation_listed"
  | "invitation_only"
  | "state_queryable"
  | "hidden"
  | "gone"
  | "invite_link_invalid";

const MEMBERSHIP_MATRIX: Readonly<
  Record<MembershipRelationState, Readonly<Record<MembershipViewer, MembershipVisibility>>>
> = {
  active: {
    self: "by_role",
    owner: "member_listed",
    member: "hidden",
    outsider: "hidden",
  },
  pending_invitation: {
    self: "invitation_only",
    owner: "invitation_listed",
    member: "hidden",
    outsider: "hidden",
  },
  removed: {
    self: "gone",
    owner: "hidden",
    member: "hidden",
    outsider: "hidden",
  },
  invitation_settled: {
    self: "invite_link_invalid",
    owner: "state_queryable",
    member: "hidden",
    outsider: "hidden",
  },
};

/** 01 §5.2 成员关系状态矩阵。 */
export const membershipVisibility = (
  state: MembershipRelationState,
  viewer: MembershipViewer,
): MembershipVisibility => MEMBERSHIP_MATRIX[state][viewer];
