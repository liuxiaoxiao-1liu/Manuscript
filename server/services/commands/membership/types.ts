/**
 * 成员与邀请命令的共享类型与依赖装配。
 *
 * 行为规则来源：02 §4（成员变化顺序）、02 §7（邀请）、02 §8（移除与归档）。
 * 本层不接触 HTTP 上下文，错误只以携带业务码的 HttpBoundaryError 上抛（07 §3）。
 */
import type { CloseReason, MrStatus } from "@contracts/enums";
import type { TransitionKey } from "@server/domain";
import type { Database } from "@server/repositories";
import { getServiceDatabaseForWrite } from "../../deps";

export interface CommandDeps {
  readonly db?: Database;
  readonly now?: Date;
}

export interface ExecutedTransition {
  readonly mrId: string;
  readonly transition: TransitionKey;
  readonly status: MrStatus;
  readonly closeReason: CloseReason;
  readonly roundNumber: number;
}

export interface MembershipChangeResult {
  readonly replayed: boolean;
  readonly projectId: string;
  readonly archived: boolean;
  readonly transitions: readonly ExecutedTransition[];
  readonly notificationsInserted: number;
  readonly outboxInserted: number;
}

export interface RemoveMemberResult extends MembershipChangeResult {
  readonly removedUserId: string;
  readonly permissionVersion: number;
}

export interface TransferOwnershipResult {
  readonly replayed: boolean;
  readonly projectId: string;
  readonly previousOwnerId: string;
  readonly nextOwnerId: string;
  readonly removedCollaboratorRows: number;
  readonly permissionVersion: number;
  readonly notificationsInserted: number;
  readonly outboxInserted: number;
}

export interface CreateInvitationResult {
  readonly replayed: boolean;
  readonly invitationId: string;
  /** 02 §7：明文只出现一次；重放同一 op_id 时为 null。 */
  readonly token: string | null;
  readonly projectId: string;
  readonly role: string;
  readonly identityType: string;
  readonly normalizedValue: string;
  readonly expiresAt: string;
  readonly notificationsInserted: number;
  readonly outboxInserted: number;
}

export interface RevokeInvitationResult {
  readonly replayed: boolean;
  readonly invitationId: string;
  readonly revoked: boolean;
}

export interface AcceptInvitationResult {
  readonly invitationId: string;
  readonly projectId: string;
  readonly userId: string;
  readonly role: string;
  readonly wasAlreadyMember: boolean;
  readonly roleAdded: boolean;
  readonly permissionVersion: number;
  readonly transitions: readonly ExecutedTransition[];
  readonly notificationsInserted: number;
  readonly outboxInserted: number;
}

export function resolveCommandDatabase(deps: CommandDeps): Database {
  if (deps.db !== undefined) {
    return deps.db;
  }
  // getServiceDatabase 的返回类型是只读执行器，池上实际持有写事务能力；
  // 写命令统一显式从 deps 注入数据库，缺省仅用于进程内装配。
  return getServiceDatabaseForWrite();
}

export function resolveCommandNow(deps: CommandDeps): Date {
  return deps.now ?? new Date();
}
