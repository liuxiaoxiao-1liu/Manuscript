/**
 * MR 读模型的对外投影（01 §5 第 9、16 行，01 §7 派生字段，03 §3 关系优先级）。
 *
 * 投影规则集中在此，列表与详情共用同一份，避免两处各写一遍导致字段漂移。
 */
import { Role, actorOf, effectiveRoles, isSelfReview, roleAssignmentScope } from "@server/domain";
import type { MrSnapshot, ProjectSnapshot } from "@server/domain";

import type { MergeRequestDetail, MergeRequestListItem, MrViewerRelation } from "./dto";
import { resolveViewerRelation } from "./viewer-relation";

/** 03 §3：全部关系按优先级排列（发起人 > 协作者 > 被指派审稿人 > 主编）。 */
function resolveViewerRelations(
  mr: MrSnapshot,
  project: ProjectSnapshot,
  userId: string | null,
): MrViewerRelation[] {
  if (userId === null) {
    return ["reader"];
  }
  const relations: MrViewerRelation[] = [];
  if (mr.authorId === userId) {
    relations.push("author");
  }
  if (mr.collaboratorIds.includes(userId)) {
    relations.push("collaborator");
  }
  if (mr.assigneeId === userId) {
    relations.push("assignee");
  }
  if (effectiveRoles(project, userId).includes(Role.Owner)) {
    relations.push("owner");
  }
  return relations.length === 0 ? ["reader"] : relations;
}

export function toMergeRequestListItem(
  mr: MrSnapshot,
  project: ProjectSnapshot,
  userId: string | null,
): MergeRequestListItem {
  return {
    mr_id: mr.id,
    project_id: mr.projectId,
    status: mr.status,
    round_number: mr.roundNumber,
    self_review: isSelfReview(mr),
    close_reason: mr.closeReason,
    created_at: mr.createdAt,
    updated_at: mr.updatedAt,
    viewer_relation: resolveViewerRelation(mr, project, userId),
  };
}

/** 01 §5 第 16 行：角色归属按身份裁剪，读不到就是 null，不用 403 暗示存在。 */
function toRoleProjection(
  project: ProjectSnapshot,
  mr: MrSnapshot,
  userId: string | null,
): (target: string | null) => string | null {
  const scope = roleAssignmentScope(project, mr, actorOf(userId));
  return (target) => {
    if (target === null) {
      return null;
    }
    if (scope.kind === "all") {
      return target;
    }
    if (scope.kind === "user_set" && scope.userIds.includes(target)) {
      return target;
    }
    return null;
  };
}

export function toMergeRequestDetail(
  mr: MrSnapshot,
  project: ProjectSnapshot,
  userId: string | null,
): MergeRequestDetail {
  const visibleUserId = toRoleProjection(project, mr, userId);
  return {
    ...toMergeRequestListItem(mr, project, userId),
    author_id: visibleUserId(mr.authorId),
    assignee_id: visibleUserId(mr.assigneeId),
    main_revision_token: project.mainRevisionToken,
    viewer_relations: resolveViewerRelations(mr, project, userId),
  };
}
