import { and, asc, count, eq, inArray, notInArray } from "drizzle-orm";

import type { CloseReason, MrStatus } from "../../contracts/enums";
import { mergeRequests } from "../../db/schema";
import {
  APPROVED_CONFLICTED,
  APPROVED_PENDING_MERGE,
  INVALID_TRANSITION,
  TERMINAL_STATUSES,
} from "./contract-bindings";
import type { Executor, Transaction } from "./db-types";
import type { LockTracker } from "./lock-order";
import type { RepoOutcome } from "./outcomes";
import { repoFailure, repoSuccess } from "./outcomes";

// 07 §8.2：禁止 SELECT *；列白名单显式列出，字段集合由 02 §2 的 mr 表定义。
const mrColumns = {
  id: mergeRequests.id,
  projectId: mergeRequests.projectId,
  authorId: mergeRequests.authorId,
  assigneeId: mergeRequests.assigneeId,
  branchId: mergeRequests.branchId,
  status: mergeRequests.status,
  roundNumber: mergeRequests.roundNumber,
  approvedBaseToken: mergeRequests.approvedBaseToken,
  wasSelfReview: mergeRequests.wasSelfReview,
  closeReason: mergeRequests.closeReason,
  mergeSnapshot: mergeRequests.mergeSnapshot,
  createdAt: mergeRequests.createdAt,
  updatedAt: mergeRequests.updatedAt,
} as const;

export type MergeRequestRow = Pick<typeof mergeRequests.$inferSelect, keyof typeof mrColumns>;

type MrPatch = Partial<
  Pick<
    MergeRequestRow,
    | "status"
    | "roundNumber"
    | "assigneeId"
    | "approvedBaseToken"
    | "wasSelfReview"
    | "closeReason"
    | "mergeSnapshot"
    | "updatedAt"
  >
>;

export async function getMr(executor: Executor, mrId: string): Promise<MergeRequestRow | null> {
  const rows = await executor
    .select(mrColumns)
    .from(mergeRequests)
    .where(eq(mergeRequests.id, mrId))
    .limit(1);
  return rows[0] ?? null;
}

// 02 §5 锁序第二步：MR 行锁。守卫必须在这个锁内读状态，否则读到的状态可能在写之前被改掉。
export async function getMrForUpdate(
  transaction: Transaction,
  mrId: string,
  tracker?: LockTracker,
): Promise<MergeRequestRow | null> {
  tracker?.acquire("merge_request");
  const rows = await transaction
    .select(mrColumns)
    .from(mergeRequests)
    .where(eq(mergeRequests.id, mrId))
    .limit(1)
    .for("update");
  return rows[0] ?? null;
}

export interface CreateMergeRequestInput {
  readonly id: string;
  readonly projectId: string;
  readonly authorId: string;
  readonly branchId: string;
  readonly status: MrStatus;
  readonly roundNumber?: number;
  readonly assigneeId?: string | null;
  readonly approvedBaseToken?: string | null;
  readonly wasSelfReview?: boolean;
}

export async function createMergeRequest(
  transaction: Transaction,
  input: CreateMergeRequestInput,
  tracker?: LockTracker,
): Promise<MergeRequestRow> {
  tracker?.acquire("merge_request");
  const values: typeof mergeRequests.$inferInsert = {
    id: input.id,
    projectId: input.projectId,
    authorId: input.authorId,
    branchId: input.branchId,
    status: input.status,
  };
  if (input.roundNumber !== undefined) {
    values.roundNumber = input.roundNumber;
  }
  if (input.assigneeId !== undefined) {
    values.assigneeId = input.assigneeId;
  }
  if (input.approvedBaseToken !== undefined) {
    values.approvedBaseToken = input.approvedBaseToken;
  }
  if (input.wasSelfReview !== undefined) {
    values.wasSelfReview = input.wasSelfReview;
  }
  const rows = await transaction.insert(mergeRequests).values(values).returning(mrColumns);
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`MR 写入未返回行：${input.id}`);
  }
  return row;
}

export interface TransitionPatch {
  readonly status: MrStatus;
  readonly roundNumber?: number;
  readonly assigneeId?: string | null;
  readonly approvedBaseToken?: string | null;
  readonly wasSelfReview?: boolean;
  readonly closeReason?: CloseReason;
  readonly mergeSnapshot?: Record<string, unknown> | null;
}

export interface TransitionStatusInput {
  readonly mrId: string;
  readonly expectedStatus: MrStatus;
  readonly expectedRoundNumber: number;
  readonly next: TransitionPatch;
}

function buildTransitionPatch(next: TransitionPatch): MrPatch {
  const patch: MrPatch = { status: next.status, updatedAt: new Date() };
  if (next.roundNumber !== undefined) {
    patch.roundNumber = next.roundNumber;
  }
  if (next.assigneeId !== undefined) {
    patch.assigneeId = next.assigneeId;
  }
  if (next.approvedBaseToken !== undefined) {
    patch.approvedBaseToken = next.approvedBaseToken;
  }
  if (next.wasSelfReview !== undefined) {
    patch.wasSelfReview = next.wasSelfReview;
  }
  if (next.closeReason !== undefined) {
    patch.closeReason = next.closeReason;
  }
  if (next.mergeSnapshot !== undefined) {
    patch.mergeSnapshot = next.mergeSnapshot;
  }
  return patch;
}

// 条件 UPDATE：期望状态 + 期望轮次同时匹配才落，返回影响行数。
// 额外排除终态是 01 §6 不变量 3 的持久化兜底：终态行不可能被任何迁移写走。
export async function transitionStatus(
  transaction: Transaction,
  input: TransitionStatusInput,
): Promise<number> {
  const rows = await transaction
    .update(mergeRequests)
    .set(buildTransitionPatch(input.next))
    .where(
      and(
        eq(mergeRequests.id, input.mrId),
        eq(mergeRequests.status, input.expectedStatus),
        eq(mergeRequests.roundNumber, input.expectedRoundNumber),
        notInArray(mergeRequests.status, [...TERMINAL_STATUSES]),
      ),
    )
    .returning({ id: mergeRequests.id });
  return rows.length;
}

// 01 §5 分支内容可见性需要「与该分支相关」的 MR 集合；按项目 + 分支一次取出。
export async function listMergeRequestsByBranch(
  executor: Executor,
  input: { readonly projectId: string; readonly branchId: string },
): Promise<MergeRequestRow[]> {
  return executor
    .select(mrColumns)
    .from(mergeRequests)
    .where(
      and(eq(mergeRequests.projectId, input.projectId), eq(mergeRequests.branchId, input.branchId)),
    )
    .orderBy(asc(mergeRequests.createdAt), asc(mergeRequests.id));
}

// 02 §3 T21 与 02 §8 都要求「最早一条未结 MR」，排序必须与文档一致（created_at 升序，同刻按 id）。
export async function listNonTerminalMrsForProject(
  executor: Executor,
  projectId: string,
): Promise<MergeRequestRow[]> {
  return executor
    .select(mrColumns)
    .from(mergeRequests)
    .where(
      and(
        eq(mergeRequests.projectId, projectId),
        notInArray(mergeRequests.status, [...TERMINAL_STATUSES]),
      ),
    )
    .orderBy(asc(mergeRequests.createdAt), asc(mergeRequests.id));
}

export async function listNonTerminalMrsByAuthor(
  executor: Executor,
  input: { readonly projectId: string; readonly authorId: string },
): Promise<MergeRequestRow[]> {
  return executor
    .select(mrColumns)
    .from(mergeRequests)
    .where(
      and(
        eq(mergeRequests.projectId, input.projectId),
        eq(mergeRequests.authorId, input.authorId),
        notInArray(mergeRequests.status, [...TERMINAL_STATUSES]),
      ),
    )
    .orderBy(asc(mergeRequests.createdAt), asc(mergeRequests.id));
}

export async function listNonTerminalMrsByAssignee(
  executor: Executor,
  input: { readonly projectId: string; readonly assigneeId: string },
): Promise<MergeRequestRow[]> {
  return executor
    .select(mrColumns)
    .from(mergeRequests)
    .where(
      and(
        eq(mergeRequests.projectId, input.projectId),
        eq(mergeRequests.assigneeId, input.assigneeId),
        notInArray(mergeRequests.status, [...TERMINAL_STATUSES]),
      ),
    )
    .orderBy(asc(mergeRequests.createdAt), asc(mergeRequests.id));
}

export async function countNonTerminalMrsForProject(
  executor: Executor,
  projectId: string,
): Promise<number> {
  const rows = await executor
    .select({ total: count() })
    .from(mergeRequests)
    .where(
      and(
        eq(mergeRequests.projectId, projectId),
        notInArray(mergeRequests.status, [...TERMINAL_STATUSES]),
      ),
    );
  return rows[0]?.total ?? 0;
}

// 02 §3 T1 / 02 §12：单人项目复查未结集合时需要排除终态；这里给出显式的状态列表，
// 让调用方避免自己拼状态集合（NON_TERMINAL_STATUSES 由 contracts 派生）。
export async function listMrsInStatuses(
  executor: Executor,
  input: { readonly projectId: string; readonly statuses: readonly MrStatus[] },
): Promise<MergeRequestRow[]> {
  if (input.statuses.length === 0) {
    return [];
  }
  return executor
    .select(mrColumns)
    .from(mergeRequests)
    .where(
      and(
        eq(mergeRequests.projectId, input.projectId),
        inArray(mergeRequests.status, [...input.statuses]),
      ),
    )
    .orderBy(asc(mergeRequests.createdAt), asc(mergeRequests.id));
}

// ---- 协作者与轮次分别在 mr-collaborators.ts / mr-rounds.ts ----

export interface ApprovedBaseReconciliation {
  readonly status: MrStatus;
  readonly approvedBaseToken: string | null;
  readonly conflict: boolean;
}

export interface ReconcileApprovedBaseInput {
  readonly mrId: string;
  readonly expectedRoundNumber: number;
  readonly approvedBaseToken: string;
  readonly currentMainRevisionToken: string;
  readonly hasIntersection: boolean;
}

// 02 §3 T8 / 02 §5 ③：主干推进后对「已通过待合并」的二选一落库。
// 有段落交集 → 迁 approved_conflicted；无交集 → 只刷锚点，状态与轮次都不动。
// 交集本身来自内容模块，仓储只按传入布尔值写，避免把冲突判定塞进数据层。
export async function reconcileApprovedBase(
  transaction: Transaction,
  input: ReconcileApprovedBaseInput,
): Promise<RepoOutcome<ApprovedBaseReconciliation>> {
  const patch: MrPatch = input.hasIntersection
    ? { status: APPROVED_CONFLICTED, updatedAt: new Date() }
    : { approvedBaseToken: input.currentMainRevisionToken, updatedAt: new Date() };
  const rows = await transaction
    .update(mergeRequests)
    .set(patch)
    .where(
      and(
        eq(mergeRequests.id, input.mrId),
        eq(mergeRequests.status, APPROVED_PENDING_MERGE),
        eq(mergeRequests.roundNumber, input.expectedRoundNumber),
        eq(mergeRequests.approvedBaseToken, input.approvedBaseToken),
      ),
    )
    .returning({
      status: mergeRequests.status,
      approvedBaseToken: mergeRequests.approvedBaseToken,
    });
  const row = rows[0];
  if (row === undefined) {
    return repoFailure(INVALID_TRANSITION);
  }
  return repoSuccess({
    status: row.status,
    approvedBaseToken: row.approvedBaseToken,
    conflict: input.hasIntersection,
  });
}
