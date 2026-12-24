/**
 * 有效成员列表（01 §5 第 15 行、01 §5.2、02 §9 第 9 条「成员列表只含有效成员」）。
 *
 * 只有主编可见；其他身份（含已移除成员）一律 404，不用 403 暗示项目成员规模（01 §8）。
 */
import { actorOf, decideResourceAccess, memberListScope } from "@server/domain";
import { HttpBoundaryError, notVisible } from "@server/http";
import { listActiveMemberRowsWithNames } from "@server/repositories";

import { resolveExecutor, type ReadServiceDeps } from "./deps";
import type { ActiveMemberEntry, MemberListResult } from "./dto";
import { loadProjectById, toActiveMemberEntries } from "./read-store";

export async function listActiveMembers(
  actorId: string | null,
  projectId: string,
  deps: ReadServiceDeps = {},
): Promise<MemberListResult> {
  const executor = resolveExecutor(deps);
  const model = await loadProjectById(executor, projectId);
  if (model === null) {
    throw notVisible();
  }

  const actor = actorOf(actorId);
  const decision = decideResourceAccess({
    project: model.snapshot,
    actor,
    resource: "member_list",
  });
  if (!decision.visible) {
    throw new HttpBoundaryError(decision.code);
  }
  // 矩阵与作用域双保险：漏掉作用域检查就等于把成员名单开放给所有能看项目的人。
  if (memberListScope(model.snapshot, actor).kind === "none") {
    throw notVisible();
  }

  const rows = await listActiveMemberRowsWithNames(executor, projectId);
  const names = new Map(rows.map((row) => [row.userId, row.displayName]));
  const items: ActiveMemberEntry[] = toActiveMemberEntries(rows).map((entry) => ({
    user_id: entry.userId,
    display_name: names.get(entry.userId) ?? "",
    roles: entry.roles,
    joined_at: entry.joinedAt.toISOString(),
  }));
  return { items, total: items.length };
}
