/**
 * 更新项目设置（02 §3.1）：仅主编可改项目名称与简介，`slug` 不可改。
 *
 * 守卫顺序：项目不存在 404 → 有效角色不含 OWNER 403 → 归档 410。
 * 不改主干指针、不递增 `permission_version`、不写通知（02 §3.1 副作用列为「无通知」）。
 */
import { eq } from "drizzle-orm";

import { projects } from "@db/schema";
import { Role, effectiveRoles } from "@server/domain";
import { ERROR_CODES, HttpBoundaryError, notVisible } from "@server/http";
import { createLockTracker, lockProject } from "@server/repositories";

import { getServiceDatabaseForWrite } from "../../deps";
import type { ProjectOverview } from "../../dto";
import { loadProjectById, sortRoles } from "../../read-store";
import type { ProjectCommandDeps, UpdateProjectInput } from "./types";

export async function updateProject(
  actorId: string | null,
  projectId: string,
  input: UpdateProjectInput,
  deps: ProjectCommandDeps = {},
): Promise<ProjectOverview> {
  if (actorId === null) {
    throw new HttpBoundaryError(ERROR_CODES.unauthenticated);
  }
  const db = deps.db ?? getServiceDatabaseForWrite();
  const now = deps.now ?? new Date();

  return db.transaction(async (transaction) => {
    // 02 §3.1：先取项目行锁，串行化并发更新并避免丢失更新。
    const tracker = createLockTracker();
    const locked = await lockProject(transaction, projectId, tracker);
    if (locked === null) {
      throw notVisible();
    }
    const project = await loadProjectById(transaction, projectId);
    if (project === null) {
      throw notVisible();
    }
    const roles = effectiveRoles(project.snapshot, actorId);
    if (!roles.includes(Role.Owner)) {
      throw new HttpBoundaryError(ERROR_CODES.forbidden);
    }
    if (project.snapshot.archived) {
      throw new HttpBoundaryError(ERROR_CODES.project_archived);
    }

    await transaction
      .update(projects)
      .set({ name: input.name, intro: input.intro, updatedAt: now })
      .where(eq(projects.id, projectId));

    return {
      slug: project.snapshot.slug,
      name: input.name,
      intro: input.intro,
      archived: project.snapshot.archived,
      read_only: project.snapshot.archived,
      viewer_roles: sortRoles(roles),
    };
  });
}
