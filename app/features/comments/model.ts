// 评论、讨论串与轮次开关的纯逻辑：查询参数、排序分组、请求形状与状态文案。
// 行为口径见 03-frontend §8/§11 与 02-backend §11；本文件不发送请求、不推断权限（03 §1）。

import { THREAD_STATUS, type ThreadStatus } from "@contracts/enums";

import { buildListQuery, type ListParams } from "../../shared/api/client";
import type { CommentEntry } from "../../shared/api/types";

export type CommentsScope = "latest" | "all";

export const DEFAULT_COMMENTS_SCOPE: CommentsScope = "latest";

export const COMMENTS_SCOPE_OPTIONS: readonly { value: CommentsScope; label: string }[] = [
  { value: "latest", label: "仅最新轮次" },
  { value: "all", label: "全部历史" },
];

/** 03 §8：轮次区域默认仅最新轮次，切换后以 scope 查询参数告知服务端。 */
export const commentsScopeQuery = (scope: CommentsScope): string =>
  scope === "all" ? "scope=all" : "scope=latest";

export const commentsApiBase = (slug: string, mrId: string): string =>
  `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}`;

/** 评论列表路径；游标与 snapshot_token 由共享 buildListQuery 原样编码透传（03 §5）。 */
export const commentsPath = (
  slug: string,
  mrId: string,
  scope: CommentsScope = DEFAULT_COMMENTS_SCOPE,
  paging: ListParams = {},
): string =>
  buildListQuery(`${commentsApiBase(slug, mrId)}/comments?${commentsScopeQuery(scope)}`, paging);

const compareText = (left: string, right: string): number => {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
};

const compareComments = (left: CommentEntry, right: CommentEntry): number => {
  if (left.round_number !== right.round_number) {
    return left.round_number - right.round_number;
  }
  const byTime = compareText(left.created_at, right.created_at);
  if (byTime !== 0) return byTime;
  return compareText(left.comment_id, right.comment_id);
};

/** 评论排序：轮次升序 → 创建时间升序 → comment_id 兜底，保证跨轮次历史稳定。 */
export const sortComments = (entries: readonly CommentEntry[]): CommentEntry[] =>
  [...entries].sort(compareComments);

export interface CommentThread {
  readonly threadId: string;
  readonly paragraphId: string | null;
  /** 02 §11.1：来自后端评论条目的 thread_status，不再由前端默认 open。 */
  readonly status: ThreadStatus | null;
  readonly comments: CommentEntry[];
}

const threadStatusOf = (comments: readonly CommentEntry[]): ThreadStatus | null => {
  for (const comment of comments) {
    if (comment.thread_status !== null) return comment.thread_status;
  }
  return null;
};

export interface GroupedComments {
  readonly threads: CommentThread[];
  readonly general: CommentEntry[];
}

/** 按 thread_id 分组；未挂讨论串的评论保留为 general，讨论串按最早评论排序。 */
export const groupComments = (entries: readonly CommentEntry[]): GroupedComments => {
  const sorted = sortComments(entries);
  const general: CommentEntry[] = [];
  const threadMap = new Map<string, CommentEntry[]>();
  for (const comment of sorted) {
    if (comment.thread_id === null) {
      general.push(comment);
      continue;
    }
    const existing = threadMap.get(comment.thread_id);
    if (existing === undefined) {
      threadMap.set(comment.thread_id, [comment]);
    } else {
      existing.push(comment);
    }
  }
  const threads: CommentThread[] = [...threadMap.entries()].map(([threadId, comments]) => ({
    threadId,
    paragraphId: comments[0]?.paragraph_id ?? null,
    status: threadStatusOf(comments),
    comments,
  }));
  threads.sort((left, right) => {
    const leftFirst = left.comments[0];
    const rightFirst = right.comments[0];
    if (leftFirst !== undefined && rightFirst !== undefined) {
      const byFirst = compareComments(leftFirst, rightFirst);
      if (byFirst !== 0) return byFirst;
    }
    return compareText(left.threadId, right.threadId);
  });
  return { threads, general };
};

export interface CommentDraft {
  readonly body: string;
  readonly paragraphId: string;
  readonly threadId: string;
}

export const EMPTY_COMMENT_DRAFT: CommentDraft = { body: "", paragraphId: "", threadId: "" };

/** 表单前置校验：与服务端规则对齐（正文非空白；thread_id 必须搭配 paragraph_id）。 */
export const commentDraftError = (draft: CommentDraft): string | null => {
  if (draft.body.trim().length === 0) {
    return "请填写评论正文";
  }
  if (draft.threadId.trim().length > 0 && draft.paragraphId.trim().length === 0) {
    return "填写讨论串 ID 时需同时填写段落 ID";
  }
  return null;
};

export type CreateCommentBody = {
  body: string;
  paragraph_id?: string;
  thread_id?: string;
};

/** POST .../comments 的请求体；不发送空的可选字段，避免服务端把空串当 ID。 */
export const createCommentBody = (draft: CommentDraft): CreateCommentBody | null => {
  if (commentDraftError(draft) !== null) {
    return null;
  }
  const paragraphId = draft.paragraphId.trim();
  const threadId = draft.threadId.trim();
  return {
    body: draft.body,
    ...(paragraphId.length > 0 ? { paragraph_id: paragraphId } : {}),
    ...(threadId.length > 0 ? { thread_id: threadId } : {}),
  };
};

export interface CommentWriteSpec {
  readonly method: "POST" | "PATCH";
  readonly path: string;
  readonly body: Record<string, unknown> | null;
}

export const createCommentRequest = (
  slug: string,
  mrId: string,
  draft: CommentDraft,
): CommentWriteSpec | null => {
  const body = createCommentBody(draft);
  if (body === null) {
    return null;
  }
  return {
    method: "POST",
    path: `${commentsApiBase(slug, mrId)}/comments`,
    body: { ...body },
  };
};

const [OPEN_THREAD, RESOLVED_THREAD] = THREAD_STATUS;

export const nextThreadStatus = (status: ThreadStatus): ThreadStatus =>
  status === RESOLVED_THREAD ? OPEN_THREAD : RESOLVED_THREAD;

export const threadActionLabel = (status: ThreadStatus): string =>
  status === RESOLVED_THREAD ? "重新打开" : "标记已解决";

/** PATCH .../threads/[threadId] { status: "open" | "resolved" }。 */
export const threadStatusRequest = (
  slug: string,
  mrId: string,
  threadId: string,
  status: ThreadStatus,
): CommentWriteSpec => ({
  method: "PATCH",
  path: `${commentsApiBase(slug, mrId)}/threads/${encodeURIComponent(threadId)}`,
  body: { status },
});
