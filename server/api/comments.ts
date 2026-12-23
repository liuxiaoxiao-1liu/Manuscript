/**
 * 评论与讨论串的请求载荷形状。
 *
 * 只校验字段形状、长度与枚举；可见性、可写身份与轮次由服务层判定（01 §8、01 §10）。
 */
import { THREAD_STATUS } from "@contracts/enums";
import { z } from "zod";
import { opaqueIdSchema } from "./identifiers";
import { parseWith } from "./result";
import type { ParseResult } from "./result";

export const MAX_COMMENT_BODY_LENGTH = 4000;
export const COMMENTS_SCOPE = ["latest", "all"] as const;
export type CommentsScope = (typeof COMMENTS_SCOPE)[number];

const commentBodySchema = z
  .string()
  .max(MAX_COMMENT_BODY_LENGTH)
  .refine((value) => value.trim().length > 0, { message: "评论正文不能仅包含空白" });

export const createCommentBodySchema = z.strictObject({
  body: commentBodySchema,
  paragraph_id: opaqueIdSchema.nullable().optional(),
  thread_id: opaqueIdSchema.nullable().optional(),
});

export type CreateCommentBody = z.output<typeof createCommentBodySchema>;

export function parseCreateCommentBody(input: unknown): ParseResult<CreateCommentBody> {
  return parseWith(createCommentBodySchema, input);
}

export const threadStatusSchema = z.enum(THREAD_STATUS);

export const threadStatusBodySchema = z.strictObject({
  status: threadStatusSchema,
});

export type ThreadStatusBody = z.output<typeof threadStatusBodySchema>;

export function parseThreadStatusBody(input: unknown): ParseResult<ThreadStatusBody> {
  return parseWith(threadStatusBodySchema, input);
}

export const commentsScopeSchema = z.enum(COMMENTS_SCOPE);

const queryValueSchema = z.string().max(512);

export const commentsListQuerySchema = z.strictObject({
  scope: commentsScopeSchema.optional(),
  cursor: queryValueSchema.optional(),
  snapshot_token: queryValueSchema.optional(),
  page_size: queryValueSchema.optional(),
});

export type CommentsListQuery = z.output<typeof commentsListQuerySchema>;

export function parseCommentsListQuery(input: unknown): ParseResult<CommentsListQuery> {
  return parseWith(commentsListQuerySchema, input);
}
