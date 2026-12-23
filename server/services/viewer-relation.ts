/**
 * 「我与该 MR 的关系」判定（03 §3 末行：发起人 > 协作者 > 被指派审稿人 > 主编）。
 *
 * 只做关系求值，不做可见性判定：是否可见由 01 §10 的可见性裁决器决定，
 * 两者分开才能保证「不可见一律 404」不依赖关系判定的完备性。
 */
import { Role, effectiveRoles } from "@server/domain";
import type { MrSnapshot, ProjectSnapshot } from "@server/domain";

import type { MrViewerRelation } from "./dto";

/**
 * `reader` 是兜底分支：01 §2 里读者等于「该项目无任何角色」，这种身份在 MR 资源上
 * 已被裁决器判为不可见（01 §5 第 9 行），因此列表与详情都不会真的产出 `reader`。
 * 保留它是为了让关系求值对任何输入都有确定结果，而不是返回 undefined。
 */
export function resolveViewerRelation(
  mr: MrSnapshot,
  project: ProjectSnapshot,
  userId: string | null,
): MrViewerRelation {
  if (userId === null) {
    return "reader";
  }
  if (mr.authorId === userId) {
    return "author";
  }
  if (mr.collaboratorIds.includes(userId)) {
    return "collaborator";
  }
  if (mr.assigneeId === userId) {
    return "assignee";
  }
  if (effectiveRoles(project, userId).includes(Role.Owner)) {
    return "owner";
  }
  return "reader";
}
