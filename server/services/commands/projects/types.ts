/**
 * 项目创建命令的输入 / 输出契约（02 §3.1）。
 *
 * 响应键集是 02 §11.1 的 `CreateProjectResult` 单一事实源，前端只做同名映射。
 */
import type { Database } from "@server/repositories";

export interface ProjectCommandDeps {
  readonly db?: Database;
  readonly now?: Date;
  readonly newId?: () => string;
  readonly newToken?: () => string;
}

export interface CreateProjectInput {
  readonly slug: string;
  readonly name: string;
  readonly intro?: string | null;
}

export interface CreateProjectResult {
  readonly project_id: string;
  readonly slug: string;
  readonly name: string;
  readonly intro: string | null;
  readonly role: string;
  readonly main_revision_seq: number;
  readonly main_revision_token: string;
  readonly permission_version: number;
}

/** 02 §3.1：项目设置更新只收名称与简介，slug 不可改。 */
export interface UpdateProjectInput {
  readonly name: string;
  readonly intro: string | null;
}
