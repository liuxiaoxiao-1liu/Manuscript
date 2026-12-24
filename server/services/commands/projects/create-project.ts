/**
 * 创建项目（02 §3.1）：任意已登录用户可创建，创建者立即成为 OWNER 并写入有效成员关系。
 *
 * 事务内先插项目再写 OWNER 成员行；slug 唯一冲突视为 400 invalid_request。
 * 不写通知（02 §3.1 通知列为「无」）。
 */
import { randomUUID } from "node:crypto";

import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import type { Database } from "@server/repositories";
import {
  OWNER_ROLE,
  addMemberRole,
  incrementPermissionVersion,
  insertProject,
} from "@server/repositories";

import { getServiceDatabaseForWrite } from "../../deps";
import type { CreateProjectInput, CreateProjectResult, ProjectCommandDeps } from "./types";

function resolveDb(deps: ProjectCommandDeps): Database {
  return deps.db ?? getServiceDatabaseForWrite();
}

export async function createProject(
  actorId: string | null,
  input: CreateProjectInput,
  deps: ProjectCommandDeps = {},
): Promise<CreateProjectResult> {
  if (actorId === null) {
    throw new HttpBoundaryError(ERROR_CODES.unauthenticated);
  }
  const db = resolveDb(deps);
  const newId = deps.newId ?? (() => `project-${randomUUID()}`);
  const newToken = deps.newToken ?? (() => randomUUID());
  const projectId = newId();
  const token = newToken();
  const intro = input.intro ?? null;
  let permissionVersion = 0;

  await db.transaction(async (transaction) => {
    const inserted = await insertProject(transaction, {
      id: projectId,
      slug: input.slug,
      name: input.name,
      intro,
      mainRevisionSeq: 0,
      mainRevisionToken: token,
    });
    if (inserted === null) {
      throw new HttpBoundaryError(ERROR_CODES.invalid_request, { cause: { reason: "slug" } });
    }
    const member = await addMemberRole(transaction, {
      projectId,
      userId: actorId,
      role: OWNER_ROLE,
    });
    if (member === null) {
      throw new Error(`创建项目的 OWNER 成员行写入失败：${projectId}`);
    }
    permissionVersion = await incrementPermissionVersion(transaction, actorId);
  });

  return {
    project_id: projectId,
    slug: input.slug,
    name: input.name,
    intro,
    role: OWNER_ROLE,
    main_revision_seq: 0,
    main_revision_token: token,
    permission_version: permissionVersion,
  };
}
