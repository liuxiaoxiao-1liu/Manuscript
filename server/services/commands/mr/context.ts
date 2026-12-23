/**
 * 命令层的加锁读取与轮次写入：项目行 → MR 行的锁序与 02 §5 一致。
 *
 * 写路径必须在同一事务内完成锁内复检、条件 UPDATE、通知与 outbox（02 §6、07 §8.2）。
 */
import { and, eq } from "drizzle-orm";

import { branches } from "@db/schema";
import type { MrStatus } from "@contracts/enums";
import { ErrorCodes } from "@server/domain";
import type { MrSnapshot, ProjectSnapshot } from "@server/domain";
import type {
  LockTracker,
  MergeRequestRow,
  ProjectPointer,
  Transaction,
} from "@server/repositories";
import {
  createMrRound,
  getBranchHeadCommitId,
  getMrForUpdate,
  listActiveMemberRows,
  listCollaboratorIds,
  listNonTerminalMrsForProject,
  lockProject,
} from "@server/repositories";

import {
  buildProjectSnapshot,
  loadBranchFacts,
  toMrSnapshot,
  toMrSnapshots,
} from "../../read-store";
import { CommandAbort } from "./runtime";

export async function lockProjectSnapshot(
  transaction: Transaction,
  projectId: string,
  tracker: LockTracker,
): Promise<ProjectSnapshot | null> {
  const pointer: ProjectPointer | null = await lockProject(transaction, projectId, tracker);
  if (pointer === null) {
    return null;
  }
  const memberRows = await listActiveMemberRows(transaction, projectId);
  return buildProjectSnapshot(pointer, memberRows);
}

export async function loadOpenMrSnapshots(
  transaction: Transaction,
  projectId: string,
): Promise<MrSnapshot[]> {
  const rows = await listNonTerminalMrsForProject(transaction, projectId);
  return toMrSnapshots(transaction, rows);
}

export interface LockedMr {
  readonly row: MergeRequestRow;
  readonly snapshot: MrSnapshot;
}

export async function lockMrSnapshot(
  transaction: Transaction,
  projectId: string,
  mrId: string,
  tracker: LockTracker,
): Promise<LockedMr | null> {
  // 02 §5 锁序第二步；项目不匹配按不存在处理（01 §1 所有项目内查询带 project_id）。
  const row = await getMrForUpdate(transaction, mrId, tracker);
  if (row === null || row.projectId !== projectId) {
    return null;
  }
  const collaboratorIds = await listCollaboratorIds(transaction, mrId);
  const branchFacts = await loadBranchFacts(transaction, [row.branchId]);
  return {
    row,
    snapshot: toMrSnapshot(row, collaboratorIds, branchFacts.get(row.branchId)),
  };
}

export interface BranchReference {
  readonly id: string;
}

export async function loadBranchInProject(
  transaction: Transaction,
  projectId: string,
  branchId: string,
): Promise<BranchReference | null> {
  const rows = await transaction
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.id, branchId), eq(branches.projectId, projectId)))
    .limit(1);
  return rows[0] ?? null;
}

export interface CreateRoundInput {
  readonly mrId: string;
  readonly roundNumber: number;
  readonly branchId: string;
  readonly project: ProjectSnapshot;
  /** 当前 MR 状态；轮次行写入失败时随 invalid_transition 回传（01 §7）。 */
  readonly mrStatus?: MrStatus;
}

/**
 * 02 §2.1.2：base 写主干 seq 的十进制字符串，head 写分支头提交 id。
 * 轮次行缺失或重复都是状态不一致，转成 invalid_transition 回滚整笔事务。
 */
export async function createRoundRow(
  transaction: Transaction,
  input: CreateRoundInput,
): Promise<void> {
  const headRevisionInternal = await getBranchHeadCommitId(transaction, input.branchId);
  const row = await createMrRound(transaction, {
    id: `${input.mrId}-round-${input.roundNumber}`,
    mrId: input.mrId,
    roundNumber: input.roundNumber,
    baseRevisionInternal: String(input.project.mainRevisionSeq),
    headRevisionInternal,
  });
  if (row === null) {
    throw new CommandAbort(ErrorCodes.InvalidTransition, input.mrStatus);
  }
}
