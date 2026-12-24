/**
 * 创建分支（02 §3.1）：项目有效成员中持 OWNER 或 AUTHOR 者可创建，并成为分支所有者。
 *
 * 守卫顺序：非成员（含仅 READER 行）404 → 归档 410 → 角色不足 403；无通知。
 */
import { randomUUID } from "node:crypto";

import { Role, effectiveRoles } from "@server/domain";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import type { Database } from "@server/repositories";
import { createLockTracker, insertBranch, lockProject } from "@server/repositories";

import { getServiceDatabaseForWrite } from "../../deps";
import { loadProjectSnapshot } from "./context";
import type { BranchCommandDeps, CreateBranchInput, CreateBranchResult } from "./types";

function resolveDb(deps: BranchCommandDeps): Database {
  return deps.db ?? getServiceDatabaseForWrite();
}

export async function createBranch(
  actorId: string | null,
  input: CreateBranchInput,
  deps: BranchCommandDeps = {},
): Promise<CreateBranchResult> {
  if (actorId === null) {
    throw new HttpBoundaryError(ERROR_CODES.unauthenticated);
  }
  const db = resolveDb(deps);
  const newId = deps.newId ?? ((prefix: string) => `${prefix}-${randomUUID()}`);

  return db.transaction(async (transaction) => {
    const tracker = createLockTracker();
    const pointer = await lockProject(transaction, input.projectId, tracker);
    if (pointer === null) {
      throw new HttpBoundaryError(ERROR_CODES.not_found);
    }
    const project = await loadProjectSnapshot(transaction, pointer);
    const roles = effectiveRoles(project, actorId);
    if (roles.length === 0) {
      throw new HttpBoundaryError(ERROR_CODES.not_found);
    }
    if (project.archived) {
      throw new HttpBoundaryError(ERROR_CODES.project_archived);
    }
    if (!roles.includes(Role.Owner) && !roles.includes(Role.Author)) {
      throw new HttpBoundaryError(ERROR_CODES.forbidden);
    }

    const branch = await insertBranch(transaction, {
      id: newId("branch"),
      projectId: input.projectId,
      ownerId: actorId,
      name: input.name,
    });
    return {
      branch_id: branch.id,
      project_id: branch.projectId,
      name: branch.name,
      owner_id: branch.ownerId,
      abandoned_mark: branch.abandonedMark,
    };
  });
}
