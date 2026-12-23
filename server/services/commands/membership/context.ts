/**
 * 命令共享上下文：事务内读取项目快照、MR 快照与 outbox 幂等标记。
 *
 * 02 §4 的顺序为 关闭或解指派 → 自审重算 → outbox，本模块只负责取数与幂等判定。
 */
import type { ErrorCode } from "@contracts/enums";
import { actorOf } from "@server/domain";
import type { MainRevisionSummary, MrSnapshot, ProjectSnapshot } from "@server/domain";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import type { Executor, MemberRow, ProjectPointer, Transaction } from "@server/repositories";
import { listActiveMemberRows, listNonTerminalMrsForProject } from "@server/repositories";

import { buildProjectSnapshot, toMrSnapshots } from "../../read-store";
import { findOutboxMarker } from "./store";
import type { OutboxMarkerRow } from "./store";

export function mainSummaryOf(pointer: ProjectPointer): MainRevisionSummary {
  // 01 §7：version_no 严格等于内部 seq。
  return {
    seq: pointer.mainRevisionSeq,
    token: pointer.mainRevisionToken,
    versionNo: pointer.mainRevisionSeq,
  };
}

export async function loadSnapshot(
  executor: Executor,
  pointer: ProjectPointer,
): Promise<ProjectSnapshot> {
  const rows: MemberRow[] = await listActiveMemberRows(executor, pointer.id);
  return buildProjectSnapshot(pointer, rows);
}

export async function loadOpenMrSnapshots(
  executor: Executor,
  projectId: string,
): Promise<readonly MrSnapshot[]> {
  const rows = await listNonTerminalMrsForProject(executor, projectId);
  return toMrSnapshots(executor, rows);
}

export interface ReplayCheckInput {
  readonly opId: string;
  readonly actorId: string;
  readonly projectId: string;
}

/**
 * 02 §6 / §8：op_id 唯一索引是入队侧幂等标记；命中时不再写任何成员状态、通知或新 outbox。
 * 重放者与首次操作者必须一致，否则按不可见失败，避免拿别人的 op_id 探测资源。
 */
export async function findReplayMarker(
  transaction: Transaction,
  input: ReplayCheckInput,
): Promise<OutboxMarkerRow | null> {
  const row = await findOutboxMarker(transaction, input.opId);
  if (row === null) {
    return null;
  }
  const recordedProject = row.payload.project_id;
  const recordedActor = row.payload.actor_user_id;
  if (recordedProject !== input.projectId) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request);
  }
  if (typeof recordedActor === "string" && recordedActor !== input.actorId) {
    throw new HttpBoundaryError(ERROR_CODES.forbidden);
  }
  return row;
}

export function actorFor(userId: string | null) {
  return actorOf(userId);
}

export function codeError(code: ErrorCode): HttpBoundaryError {
  return new HttpBoundaryError(code);
}
