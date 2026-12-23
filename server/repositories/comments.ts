import { and, asc, count, eq, sql, type SQL } from "drizzle-orm";

import type { ThreadStatus } from "../../contracts/enums";
import { comments, mergeRequestRounds, paragraphs, threads } from "../../db/schema";
import type { Executor, Transaction } from "./db-types";

const commentColumns = {
  id: comments.id,
  mrId: comments.mrId,
  roundNumber: comments.roundNumber,
  paragraphId: comments.paragraphId,
  authorId: comments.authorId,
  threadId: comments.threadId,
  body: comments.body,
  createdAt: comments.createdAt,
} as const;

export type CommentRow = Pick<typeof comments.$inferSelect, keyof typeof commentColumns>;

// 坐标准确到微秒，避免同一毫秒多行时漏项（02 §10 游标口径）。
const COMMENT_SORT_KEY = sql<string>`to_char(${comments.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const commentPageColumns = {
  ...commentColumns,
  sortKey: COMMENT_SORT_KEY,
  threadStatus: threads.status,
} as const;

export interface CommentPageRow extends CommentRow {
  readonly sortKey: string;
  readonly threadStatus: ThreadStatus | null;
}

export interface CommentCursor {
  readonly sortKey: string;
  readonly id: string;
}

export interface CommentScopeFilter {
  readonly mrId: string;
  readonly roundNumber?: number | undefined;
}

function scopeConditions(input: CommentScopeFilter): SQL[] {
  const conditions: SQL[] = [eq(comments.mrId, input.mrId)];
  if (input.roundNumber !== undefined) {
    conditions.push(eq(comments.roundNumber, input.roundNumber));
  }
  return conditions;
}

function cursorCondition(cursor: CommentCursor): SQL {
  return sql`(${comments.createdAt}, ${comments.id}) > (${cursor.sortKey}::timestamptz, ${cursor.id}::text)`;
}

export interface CommentPageInput extends CommentScopeFilter {
  readonly cursor?: CommentCursor | null | undefined;
  readonly limit: number;
}

export interface CommentPage {
  readonly rows: CommentPageRow[];
  readonly hasMore: boolean;
}

// 先按下推条件过滤再分页，多取一行判断是否还有下一页（02 §10）。
export async function listCommentPage(
  executor: Executor,
  input: CommentPageInput,
): Promise<CommentPage> {
  const conditions = scopeConditions(input);
  if (input.cursor !== undefined && input.cursor !== null) {
    conditions.push(cursorCondition(input.cursor));
  }
  // 左连接讨论串一次取回状态，避免逐条回查（02 §11.1，07 §8.2）。
  const rows = await executor
    .select(commentPageColumns)
    .from(comments)
    .leftJoin(threads, and(eq(threads.id, comments.threadId), eq(threads.mrId, comments.mrId)))
    .where(and(...conditions))
    .orderBy(asc(comments.createdAt), asc(comments.id))
    .limit(input.limit + 1);
  return { rows: rows.slice(0, input.limit), hasMore: rows.length > input.limit };
}

export async function countComments(
  executor: Executor,
  input: CommentScopeFilter,
): Promise<number> {
  const rows = await executor
    .select({ total: count() })
    .from(comments)
    .where(and(...scopeConditions(input)));
  return rows[0]?.total ?? 0;
}

export interface InsertCommentInput {
  readonly id: string;
  readonly mrId: string;
  readonly roundNumber: number;
  readonly paragraphId: string | null;
  readonly authorId: string;
  readonly threadId: string | null;
  readonly body: string;
  readonly createdAt?: Date | undefined;
}

export async function insertComment(
  transaction: Transaction,
  input: InsertCommentInput,
): Promise<CommentRow> {
  const values: typeof comments.$inferInsert = {
    id: input.id,
    mrId: input.mrId,
    roundNumber: input.roundNumber,
    paragraphId: input.paragraphId,
    authorId: input.authorId,
    threadId: input.threadId,
    body: input.body,
  };
  if (input.createdAt !== undefined) {
    values.createdAt = input.createdAt;
  }
  const rows = await transaction.insert(comments).values(values).returning(commentColumns);
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`评论写入未返回行：${input.id}`);
  }
  return row;
}

// 评论的 voided 标记来自所在轮次行（03 §8）；一次取回避免逐条回查（07 §8.2）。
export async function listRoundVoidedFlags(
  executor: Executor,
  mrId: string,
): Promise<Map<number, boolean>> {
  const rows = await executor
    .select({
      roundNumber: mergeRequestRounds.roundNumber,
      voidedAt: mergeRequestRounds.voidedAt,
    })
    .from(mergeRequestRounds)
    .where(eq(mergeRequestRounds.mrId, mrId));
  const flags = new Map<number, boolean>();
  for (const row of rows) {
    flags.set(row.roundNumber, row.voidedAt !== null);
  }
  return flags;
}

// 行内评论锚点必须属于同一项目（01 §1、07 §7 对象级授权）。
export async function paragraphExistsInProject(
  executor: Executor,
  input: { readonly paragraphId: string; readonly projectId: string },
): Promise<boolean> {
  const rows = await executor
    .select({ id: paragraphs.id })
    .from(paragraphs)
    .where(and(eq(paragraphs.id, input.paragraphId), eq(paragraphs.projectId, input.projectId)))
    .limit(1);
  return rows.length > 0;
}
