/**
 * MR 命令服务的输入 / 输出契约。
 *
 * 错误码与状态值一律引用契约与领域层常量（01 §8、AGENTS.md D-10）。
 * 返回值只用 `{ ok: true, ... } | { ok: false, code }`，HTTP 状态码映射留给 server/http（01 §7）。
 */
import type { CloseReason, ErrorCode, MrStatus } from "@contracts/enums";
import type {
  Database,
  NotificationBatchResult,
  PublishNotificationBatchInput,
  Transaction,
} from "@server/repositories";

export type NotificationPublisher = (
  transaction: Transaction,
  input: PublishNotificationBatchInput,
) => Promise<NotificationBatchResult>;

export interface MrCommandDeps {
  readonly db?: Database;
  readonly now?: Date;
  readonly newId?: (prefix: string) => string;
  readonly publish?: NotificationPublisher;
}

/** 所有命令都可带调用方幂等键，用于 outbox `op_id` 去重（02 §6）。 */
export interface CommandInput {
  readonly opId?: string;
}

export interface CreateMrInput extends CommandInput {
  readonly branchId?: string;
}

export interface AssigneeCommandInput extends CommandInput {
  readonly assigneeCandidateId?: string;
}

export interface CollaboratorCommandInput extends CommandInput {
  readonly targetUserId?: string;
}

export interface MrCommandSuccess {
  readonly ok: true;
  readonly projectId: string;
  readonly mrId: string;
  readonly status: MrStatus;
  readonly roundNumber: number;
  readonly assigneeId: string | null;
  readonly approvedBaseToken: string | null;
  readonly wasSelfReview: boolean;
  readonly closeReason: CloseReason;
  readonly collaboratorIds: readonly string[];
}

export interface MrCommandFailure {
  readonly ok: false;
  readonly code: ErrorCode;
  /** 01 §7：仅 `invalid_transition` 允许携带，值为当前 MR 状态。 */
  readonly status?: MrStatus;
}

export type MrCommandResult = MrCommandSuccess | MrCommandFailure;
