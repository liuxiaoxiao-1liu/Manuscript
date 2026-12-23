/**
 * 项目概览（01 §5 第 1 行、02 §10）。
 *
 * 公开可读，但只出白名单字段；成员额外拿到自己的角色并集（01 §3 并集规则）。
 * 归档项目仍可读基本信息（`ARCHIVED_READABLE` 含 `project_basic_info`），并标记只读。
 */
import { actorOf, decideResourceAccess, effectiveRoles } from "@server/domain";
import { HttpBoundaryError, notVisible } from "@server/http";

import { resolveExecutor, type ReadServiceDeps } from "./deps";
import type { ProjectOverview } from "./dto";
import { loadProjectBySlug, sortRoles } from "./read-store";

export async function getProjectOverview(
  actorId: string | null,
  slug: string,
  deps: ReadServiceDeps = {},
): Promise<ProjectOverview> {
  const executor = resolveExecutor(deps);
  const model = await loadProjectBySlug(executor, slug);
  if (model === null) {
    throw notVisible();
  }

  const decision = decideResourceAccess({
    project: model.snapshot,
    actor: actorOf(actorId),
    resource: "project_basic_info",
  });
  if (!decision.visible) {
    throw new HttpBoundaryError(decision.code);
  }

  return {
    slug: model.snapshot.slug,
    name: model.name,
    intro: model.intro,
    archived: model.snapshot.archived,
    read_only: model.snapshot.archived,
    // 未登录与非成员落到「读者」= 无角色（01 §2），因此并集是空数组而不是 null。
    viewer_roles: sortRoles(effectiveRoles(model.snapshot, actorId)),
  };
}
