/**
 * 评论、行内讨论串与轮次投影（02 §2、02 §10、02 §11、03 §8、04 §2.3）。
 *
 * 读写入口统一顺序：先裁决可见性，再判定可写能力，最后落库；错误以
 * HttpBoundaryError 抛出，由 HTTP 边界映射为 01 §7 的错误信封。
 */
import { randomUUID } from "node:crypto";

import type { CommentsScope } from "@server/api";
import type { ThreadStatus } from "@contracts/enums";
import { ThreadState, actorOf, decideResourceAccess, decideWriteAccess } from "@server/domain";
import {
  ERROR_CODES,
  HttpBoundaryError,
  createCursorCodec,
  createListEnvelope,
  notVisible,
} from "@server/http";
import type { ListEnvelope } from "@server/http";
import {
  countComments,
  getMrRound,
  getThreadById,
  insertComment,
  insertThread,
  listCommentPage,
  listRoundVoidedFlags,
  paragraphExistsInProject,
  updateThreadStatus as updateThreadStatusRow,
} from "@server/repositories";
import type { CommentRow, Database, Executor, Transaction } from "@server/repositories";

import {
  getServiceDatabaseForWrite,
  resolveExecutor,
  resolveNow,
  resolveSecret,
  type ReadServiceDeps,
} from "./deps";
import { requireStringSortKey, resolvePageQuery, type PageQuery } from "./list-query";
import { loadMrById, loadProjectById, type MrReadModel, type ProjectReadModel } from "./read-store";

export interface CommentEntry {
  readonly comment_id: string;
  readonly author_id: string;
  readonly body: string;
  readonly paragraph_id: string | null;
  readonly thread_id: string | null;
  /** 02 §11.1：带 thread_id 的评论投影所在讨论串当前状态；MR 级评论为 null。 */
  readonly thread_status: ThreadStatus | null;
  readonly round_number: number;
  readonly created_at: string;
  readonly voided: boolean;
}

export type CommentListResult = ListEnvelope<CommentEntry>;

export interface ThreadStatusResult {
  readonly project_id: string;
  readonly mr_id: string;
  readonly thread_id: string;
  readonly paragraph_id: string;
  readonly status: ThreadStatus;
}

export interface CommentListQuery extends PageQuery {
  readonly scope?: CommentsScope | undefined;
}

export interface CreateCommentInput {
  readonly body: string;
  readonly paragraphId?: string | null | undefined;
  readonly threadId?: string | null | undefined;
}

export interface CommentWriteDeps {
  readonly db?: Database | undefined;
  readonly newCommentId?: (() => string) | undefined;
  readonly newThreadId?: (() => string) | undefined;
}

function defaultCommentId(): string {
  return `comment-${randomUUID()}`;
}

function defaultThreadId(): string {
  return `thread-${randomUUID()}`;
}

function invalidRequest(reason: string): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.invalid_request, { cause: { reason } });
}

function resolveWriteDb(deps: CommentWriteDeps): Database {
  return deps.db ?? getServiceDatabaseForWrite();
}

function pageQueryOf(query: CommentListQuery): PageQuery {
  return {
    ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
    ...(query.snapshot_token === undefined ? {} : { snapshot_token: query.snapshot_token }),
    ...(query.page_size === undefined ? {} : { page_size: query.page_size }),
  };
}

async function loadProjectAndMr(
  executor: Executor,
  projectId: string,
  mrId: string,
): Promise<{ readonly project: ProjectReadModel; readonly mr: MrReadModel }> {
  const project = await loadProjectById(executor, projectId);
  if (project === null) {
    throw notVisible();
  }
  const mr = await loadMrById(executor, mrId);
  if (mr === null || mr.row.projectId !== projectId) {
    throw notVisible();
  }
  return { project, mr };
}

// 01 §5：行内评论、MR 级评论、讨论串状态共用同一组 MR 关系可见性。
function requireReadable(project: ProjectReadModel, mr: MrReadModel, actorId: string | null): void {
  const decision = decideResourceAccess({
    project: project.snapshot,
    actor: actorOf(actorId),
    resource: "mr_level_comment",
    mr: mr.snapshot,
  });
  if (!decision.visible) {
    throw new HttpBoundaryError(decision.code);
  }
}

// 02 §11：发起人、协作者、被指派审稿人、主编可写评论；其余可见关系一律 403。
function requireCommentWrite(project: ProjectReadModel, mr: MrReadModel, actorId: string): void {
  const decision = decideWriteAccess({
    project: project.snapshot,
    actor: actorOf(actorId),
    action: "comment",
    mr: mr.snapshot,
  });
  if (!decision.allowed) {
    throw new HttpBoundaryError(decision.code);
  }
}

function toCommentEntry(
  row: CommentRow,
  voided: boolean,
  threadStatus: ThreadStatus | null,
): CommentEntry {
  return {
    comment_id: row.id,
    author_id: row.authorId,
    body: row.body,
    paragraph_id: row.paragraphId,
    thread_id: row.threadId,
    thread_status: threadStatus,
    round_number: row.roundNumber,
    created_at: row.createdAt.toISOString(),
    voided,
  };
}

function voidedOf(flags: ReadonlyMap<number, boolean>, roundNumber: number): boolean {
  return flags.get(roundNumber) === true;
}

export async function listComments(
  actorId: string | null,
  projectId: string,
  mrId: string,
  query: CommentListQuery = {},
  deps: ReadServiceDeps = {},
): Promise<CommentListResult> {
  const executor = resolveExecutor(deps);
  const now = resolveNow(deps);
  const secret = resolveSecret(deps);
  const { project, mr } = await loadProjectAndMr(executor, projectId, mrId);
  requireReadable(project, mr, actorId);
  if (actorId === null) {
    throw notVisible();
  }
  const scope: CommentsScope = query.scope ?? "latest";
  // scope 载荷上限 200 字符（snapshot-token.ts）；mrId 已全局唯一且属于该项目。
  const page = resolvePageQuery(pageQueryOf(query), {
    scope: `comments:${mrId}:${scope}`,
    userId: actorId,
    secret,
    now,
  });
  const cursor =
    page.cursor === null
      ? null
      : { sortKey: requireStringSortKey(page.cursor), id: page.cursor.id };
  const roundNumber = scope === "latest" ? mr.snapshot.roundNumber : undefined;
  const [result, total, voidedFlags] = await Promise.all([
    listCommentPage(executor, { mrId, roundNumber, cursor, limit: page.pageSize }),
    countComments(executor, { mrId, roundNumber }),
    listRoundVoidedFlags(executor, mrId),
  ]);
  const items = result.rows.map((row) =>
    toCommentEntry(row, voidedOf(voidedFlags, row.roundNumber), row.threadStatus),
  );
  const lastRow = result.rows.at(-1);
  const nextCursor =
    result.hasMore && lastRow !== undefined
      ? createCursorCodec(secret).encode({ sortKey: lastRow.sortKey, id: lastRow.id })
      : null;
  return createListEnvelope({ items, total, nextCursor, snapshotToken: page.snapshotToken });
}

interface CommentTarget {
  readonly paragraphId: string | null;
  readonly threadId: string | null;
  readonly threadStatus: ThreadStatus | null;
}

interface CommentTargetInput {
  readonly projectId: string;
  readonly mrId: string;
  readonly paragraphId: string | null;
  readonly threadId: string | null;
  readonly newThreadId: () => string;
}

// 无 thread_id 的行内评论自动建讨论串（默认 open）；MR 级评论不挂段落与讨论串。
async function resolveCommentTarget(
  transaction: Transaction,
  input: CommentTargetInput,
): Promise<CommentTarget> {
  if (input.paragraphId === null) {
    if (input.threadId !== null) {
      throw invalidRequest("thread-requires-paragraph");
    }
    return { paragraphId: null, threadId: null, threadStatus: null };
  }
  const exists = await paragraphExistsInProject(transaction, {
    paragraphId: input.paragraphId,
    projectId: input.projectId,
  });
  if (!exists) {
    throw invalidRequest("paragraph-not-in-project");
  }
  if (input.threadId !== null) {
    const thread = await getThreadById(transaction, input.threadId);
    if (thread === null || thread.mrId !== input.mrId || thread.paragraphId !== input.paragraphId) {
      throw invalidRequest("thread-mismatch");
    }
    return { paragraphId: input.paragraphId, threadId: thread.id, threadStatus: thread.status };
  }
  const threadId = input.newThreadId();
  await insertThread(transaction, {
    id: threadId,
    mrId: input.mrId,
    paragraphId: input.paragraphId,
    status: ThreadState.Open,
  });
  return { paragraphId: input.paragraphId, threadId, threadStatus: ThreadState.Open };
}

export async function createComment(
  actorId: string,
  projectId: string,
  mrId: string,
  input: CreateCommentInput,
  deps: CommentWriteDeps = {},
): Promise<CommentEntry> {
  const db = resolveWriteDb(deps);
  const newCommentId = deps.newCommentId ?? defaultCommentId;
  const newThreadId = deps.newThreadId ?? defaultThreadId;
  return db.transaction(async (transaction) => {
    const { project, mr } = await loadProjectAndMr(transaction, projectId, mrId);
    requireCommentWrite(project, mr, actorId);
    const roundNumber = mr.snapshot.roundNumber;
    const target = await resolveCommentTarget(transaction, {
      projectId,
      mrId,
      paragraphId: input.paragraphId ?? null,
      threadId: input.threadId ?? null,
      newThreadId,
    });
    const row = await insertComment(transaction, {
      id: newCommentId(),
      mrId,
      roundNumber,
      paragraphId: target.paragraphId,
      authorId: actorId,
      threadId: target.threadId,
      body: input.body,
    });
    const round = await getMrRound(transaction, { mrId, roundNumber });
    return toCommentEntry(row, round !== null && round.voidedAt !== null, target.threadStatus);
  });
}

export async function setThreadStatus(
  actorId: string,
  projectId: string,
  mrId: string,
  threadId: string,
  status: ThreadStatus,
  deps: CommentWriteDeps = {},
): Promise<ThreadStatusResult> {
  const db = resolveWriteDb(deps);
  return db.transaction(async (transaction) => {
    const { project, mr } = await loadProjectAndMr(transaction, projectId, mrId);
    const thread = await getThreadById(transaction, threadId);
    if (thread === null || thread.mrId !== mrId) {
      throw notVisible();
    }
    const decision = decideWriteAccess({
      project: project.snapshot,
      actor: actorOf(actorId),
      action: "toggle_thread_status",
      mr: mr.snapshot,
    });
    if (!decision.allowed) {
      throw new HttpBoundaryError(decision.code);
    }
    const updated = await updateThreadStatusRow(transaction, { threadId, mrId, status });
    if (updated === null) {
      throw notVisible();
    }
    return {
      project_id: project.snapshot.projectId,
      mr_id: updated.mrId,
      thread_id: updated.id,
      paragraph_id: updated.paragraphId,
      status: updated.status,
    };
  });
}
