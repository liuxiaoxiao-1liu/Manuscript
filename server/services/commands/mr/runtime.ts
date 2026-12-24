/**
 * 命令层运行时：数据库 / 时钟 / ID / 通知发布器的解析，以及事务与失败约定。
 *
 * 事务边界由 service 层显式声明（07 §8.2），事务内只做数据库写入，不做任何外部调用。
 */
import { randomUUID } from "node:crypto";

import type { ErrorCode, MrStatus } from "@contracts/enums";
import type { MainRevisionSummary, ProjectSnapshot } from "@server/domain";
import { ErrorCodes } from "@server/domain";
import type { Database, Transaction } from "@server/repositories";
import { publishNotificationBatch } from "@server/repositories";

import { getServiceDatabaseForWrite } from "../../deps";
import type {
  MrCommandDeps,
  MrCommandFailure,
  MrCommandResult,
  MrCommandSuccess,
  NotificationPublisher,
} from "./types";

/**
 * 事务内的业务中止信号：抛出即回滚，由 withTransaction 转成 `{ ok: false, code }`。
 * `status` 只在状态迁移类（`invalid_transition`）携带，供 HTTP 信封回传当前 MR 状态（01 §7）。
 */
export class CommandAbort extends Error {
  public constructor(
    public readonly code: ErrorCode,
    public readonly status?: MrStatus,
  ) {
    super(`command aborted: ${code}`);
    this.name = "CommandAbort";
  }
}

/** 01 §7：`status` 仅 `invalid_transition` 允许携带，其它业务码一律丢弃该字段。 */
export function fail(code: ErrorCode, status?: MrStatus): MrCommandFailure {
  if (code === ErrorCodes.InvalidTransition && status !== undefined) {
    return { ok: false, code, status };
  }
  return { ok: false, code };
}

export function success(state: Omit<MrCommandSuccess, "ok">): MrCommandSuccess {
  return { ok: true, ...state };
}

/**
 * 只读 deps 把执行器暴露为 Executor；写命令需要 `Database.transaction`。
 * 这里从同一个共享池取 Database，避免命令层再建第二个连接池（07 §5）。
 */
export function resolveDb(deps: MrCommandDeps): Database {
  return deps.db ?? getServiceDatabaseForWrite();
}

export function resolveNow(deps: MrCommandDeps): Date {
  return deps.now ?? new Date();
}

export function resolveNewId(deps: MrCommandDeps): (prefix: string) => string {
  return deps.newId ?? ((prefix: string) => `${prefix}-${randomUUID()}`);
}

export function resolvePublisher(deps: MrCommandDeps): NotificationPublisher {
  return deps.publish ?? publishNotificationBatch;
}

export function mainOf(project: ProjectSnapshot): MainRevisionSummary {
  return {
    seq: project.mainRevisionSeq,
    token: project.mainRevisionToken,
    versionNo: project.mainRevisionSeq,
  };
}

/** `op_id` 前缀以 projectId 开头，便于按项目清理测试数据与排障（02 §6）。 */
export function opIdBaseOf(
  projectId: string,
  mrId: string,
  action: string,
  opId: string | undefined,
): string {
  return `${projectId}:${opId ?? randomUUID()}:${mrId}:${action}`;
}

export async function withTransaction(
  db: Database,
  body: (transaction: Transaction) => Promise<MrCommandResult>,
): Promise<MrCommandResult> {
  try {
    return await db.transaction(async (transaction) => body(transaction));
  } catch (error) {
    if (error instanceof CommandAbort) {
      return fail(error.code, error.status);
    }
    throw error;
  }
}
