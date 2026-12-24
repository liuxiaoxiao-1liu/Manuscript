/**
 * 写能力判定（01 §10 第一层的补充）：先可见性（404 / 410），再能力（403）。
 *
 * 规则来源：01 §3（分支归属优先、协作是 MR 级）、01 §8（404 / 403 边界）、
 * 02 §11（接口职责与拒绝码）、05 §5.2（越权操作一律 403）、03 §2（终态无协作管理）。
 */
import type { ErrorCode } from "@contracts/enums";

import {
  ErrorCodes,
  Role,
  effectiveRoles,
  isActiveMember,
  isSingleMemberProject,
  isTerminalStatus,
  soleMemberId,
} from "./types";
import type {
  Actor,
  BranchSnapshot,
  CommentContext,
  MrSnapshot,
  ProjectSnapshot,
  ResourceKind,
} from "./types";
import { decideResourceAccess, relationRolesOf } from "./visibility-access";

export type WriteAction =
  | "edit_branch"
  | "comment"
  | "toggle_thread_status"
  | "manage_collaborators"
  | "manage_members"
  | "revoke_invitation"
  | "transfer_ownership";

export type OperationDecision =
  { readonly allowed: true } | { readonly allowed: false; readonly code: ErrorCode };

const allowed = (): OperationDecision => ({ allowed: true });
const denied = (code: ErrorCode): OperationDecision => ({ allowed: false, code });

export interface WriteRequest {
  readonly project: ProjectSnapshot;
  readonly actor: Actor;
  readonly action: WriteAction;
  readonly mr?: MrSnapshot | null;
  readonly branch?: BranchSnapshot | null;
  readonly relatedMrs?: readonly MrSnapshot[];
  readonly comment?: CommentContext | null;
}

const ACTION_RESOURCE: Readonly<Record<WriteAction, ResourceKind>> = {
  edit_branch: "branch_content",
  comment: "mr_level_comment",
  toggle_thread_status: "thread_status",
  manage_collaborators: "mr_detail",
  manage_members: "member_list",
  revoke_invitation: "invitation_token",
  transfer_ownership: "member_list",
};

const isOwnerActor = (project: ProjectSnapshot, actor: Actor): boolean =>
  effectiveRoles(project, actor.userId).includes(Role.Owner);

function decideMemberWrite(req: WriteRequest): OperationDecision | null {
  const { project, actor, action } = req;
  if (
    action !== "manage_members" &&
    action !== "transfer_ownership" &&
    action !== "revoke_invitation"
  ) {
    return null;
  }
  if (!isActiveMember(project, actor.userId)) {
    return denied(ErrorCodes.NotFound);
  }
  if (project.archived) {
    return denied(ErrorCodes.ProjectArchived);
  }
  return isOwnerActor(project, actor) ? allowed() : denied(ErrorCodes.Forbidden);
}

function decideResourceWrite(req: WriteRequest): OperationDecision {
  const { project, actor, action } = req;
  const userId = actor.userId;
  const mr = req.mr ?? null;
  const branch = req.branch ?? null;
  switch (action) {
    case "edit_branch":
      // 01 §3 分支归属优先：写权限始终归分支所有者，主编对他人分支只读。
      return branch !== null && branch.ownerId === userId
        ? allowed()
        : denied(ErrorCodes.Forbidden);
    case "comment":
      // 01 §5 / 02 §11：主编、发起人、被指派审稿人、协作者都能写评论。
      if (mr === null || userId === null) {
        return denied(ErrorCodes.Forbidden);
      }
      return relationRolesOf(mr, userId).length > 0 || isOwnerActor(project, actor)
        ? allowed()
        : denied(ErrorCodes.Forbidden);
    case "toggle_thread_status":
      // 05 §5.2：协作者切换讨论串状态返回 403。
      if (mr === null || userId === null) {
        return denied(ErrorCodes.Forbidden);
      }
      if (mr.authorId === userId || mr.assigneeId === userId) {
        return allowed();
      }
      return isOwnerActor(project, actor) ? allowed() : denied(ErrorCodes.Forbidden);
    case "manage_collaborators":
      // 02 §11：增删协作者仅发起人；终态 MR 不允许（03 §2）。
      if (mr === null) {
        return denied(ErrorCodes.Forbidden);
      }
      if (isTerminalStatus(mr.status)) {
        return denied(ErrorCodes.InvalidTransition);
      }
      return mr.authorId === userId ? allowed() : denied(ErrorCodes.Forbidden);
    default:
      return denied(ErrorCodes.Forbidden);
  }
}

/**
 * 05 §5.2 要求「作者调用成员管理、交接等一律 403」，因此成员类操作只校验
 * 「有效成员」而不复用只读成员列表的可见性；分支与 MR 级操作仍按资源归属返回 404。
 */
export const decideWriteAccess = (req: WriteRequest): OperationDecision => {
  const memberDecision = decideMemberWrite(req);
  if (memberDecision !== null) {
    return memberDecision;
  }
  const access = decideResourceAccess({
    project: req.project,
    actor: req.actor,
    resource: ACTION_RESOURCE[req.action],
    mr: req.mr ?? null,
    branch: req.branch ?? null,
    relatedMrs: req.relatedMrs ?? [],
    comment: req.comment ?? null,
  });
  return access.visible ? decideResourceWrite(req) : denied(access.code);
};

/** 单人项目自审资格（01 §3 单人特例 + 不变量 2），供转移与合并共用。 */
export const hasSelfReviewEligibility = (project: ProjectSnapshot, mr: MrSnapshot): boolean =>
  isSingleMemberProject(project) && soleMemberId(project) === mr.authorId;
