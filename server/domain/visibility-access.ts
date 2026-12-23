/**
 * 单资源可见性裁决（01 §10 第一层的核心）：`(actor, resource, resourceId)` → 可见 / 不可见。
 *
 * 规则来源：01 §5（矩阵）、§3（角色求值）、§8（404 与 410 边界）、02 §8（归档）。
 */
import type { ErrorCode } from "@contracts/enums";

import { ErrorCodes, Role, effectiveRoles } from "./types";
import type {
  Actor,
  BranchSnapshot,
  CommentContext,
  MrSnapshot,
  ProjectSnapshot,
  ResourceKind,
} from "./types";
import {
  ARCHIVED_READABLE,
  COLLECTION_RESOURCES,
  PROJECTION_RANK,
  SCOPE_RANK,
  VISIBILITY_MATRIX,
} from "./visibility-matrix";
import type { FieldProjection, Grant, GrantScope, IdentityKind } from "./visibility-matrix";

export interface AccessRequest {
  readonly project: ProjectSnapshot;
  readonly actor: Actor;
  readonly resource: ResourceKind;
  readonly mr?: MrSnapshot | null;
  readonly branch?: BranchSnapshot | null;
  /** 分支类资源需要「与该分支相关、且当前用户是协作者或被指派审稿人」的 MR 集合。 */
  readonly relatedMrs?: readonly MrSnapshot[];
  readonly comment?: CommentContext | null;
}

export type AccessDecision =
  | {
      readonly visible: true;
      readonly projection: FieldProjection;
      readonly scope: GrantScope;
      readonly identities: readonly IdentityKind[];
    }
  | { readonly visible: false; readonly code: ErrorCode };

const invisible = (code: ErrorCode): AccessDecision => ({ visible: false, code });

export const identitiesOf = (project: ProjectSnapshot, actor: Actor): readonly IdentityKind[] => {
  if (actor.userId === null) {
    return ["anonymous"];
  }
  const roles = effectiveRoles(project, actor.userId);
  if (roles.length === 0) {
    return ["non_member"];
  }
  const identities: IdentityKind[] = [];
  if (roles.includes(Role.Owner)) {
    identities.push("owner");
  }
  if (roles.includes(Role.Author)) {
    identities.push("author");
  }
  if (roles.includes(Role.Reviewer)) {
    identities.push("reviewer");
  }
  return identities.length > 0 ? identities : ["non_member"];
};

const mergeGrants = (grants: readonly Grant[]): Grant => {
  const visible = grants.filter((grant) => grant.visible);
  if (visible.length === 0) {
    return { visible: false, projection: "whitelist", scope: "none" };
  }
  let projection: FieldProjection = "whitelist";
  let scope: GrantScope = "none";
  for (const grant of visible) {
    if (PROJECTION_RANK[grant.projection] > PROJECTION_RANK[projection]) {
      projection = grant.projection;
    }
    if (SCOPE_RANK[grant.scope] > SCOPE_RANK[scope]) {
      scope = grant.scope;
    }
  }
  return { visible: true, projection, scope };
};

export const relationRolesOf = (mr: MrSnapshot, userId: string): readonly string[] => {
  const roles: string[] = [];
  if (mr.authorId === userId) {
    roles.push("author");
  }
  if (mr.assigneeId === userId) {
    roles.push("assignee");
  }
  if (mr.collaboratorIds.includes(userId)) {
    roles.push("collaborator");
  }
  return roles;
};

/** 01 §5「自己发起的 + 协作的 / 仅被指派」的落点：单资源归属判定。 */
const relatedApplies = (req: AccessRequest): boolean => {
  const userId = req.actor.userId;
  if (userId === null) {
    return false;
  }
  if (req.mr && relationRolesOf(req.mr, userId).length > 0) {
    return true;
  }
  if (req.branch && req.branch.ownerId === userId) {
    return true;
  }
  return (req.relatedMrs ?? []).some((related) => relationRolesOf(related, userId).length > 0);
};

/**
 * 单资源判定。不可见一律 `not_found`；可见但资源不在归档可读白名单时返回 `project_archived`（01 §8）。
 * 「可见但无权」不在这里返回 403，由 `decideWriteAccess` 判定（01 §8 边界）。
 */
export const decideResourceAccess = (req: AccessRequest): AccessDecision => {
  const { project, resource } = req;
  const identities = identitiesOf(project, req.actor);
  const grants = identities.map((identity) => VISIBILITY_MATRIX[resource][identity]);
  const grant = mergeGrants(grants);
  if (!grant.visible) {
    return invisible(ErrorCodes.NotFound);
  }
  if (grant.scope === "authored") {
    if (!req.mr || req.actor.userId === null || req.mr.authorId !== req.actor.userId) {
      return invisible(ErrorCodes.NotFound);
    }
  }
  if (grant.scope === "related" && !COLLECTION_RESOURCES.includes(resource)) {
    if (!relatedApplies(req)) {
      return invisible(ErrorCodes.NotFound);
    }
  }
  if (project.archived && !ARCHIVED_READABLE.includes(resource)) {
    return invisible(ErrorCodes.ProjectArchived);
  }
  return { visible: true, projection: grant.projection, scope: grant.scope, identities };
};
