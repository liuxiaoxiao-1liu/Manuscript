// 评论列表读取：只把统一 ApiError 转成结果对象，分流交给页面（03-frontend §4/§11）。

import { ApiError, apiFetch, type ListParams } from "../../shared/api/client";
import type { CommentListResult } from "../../shared/api/types";
import { commentsPath, DEFAULT_COMMENTS_SCOPE, type CommentsScope } from "./model";

export type CommentsPageResult =
  | { readonly kind: "ok"; readonly data: CommentListResult }
  | { readonly kind: "failure"; readonly error: ApiError };

export async function readCommentsPage(
  slug: string,
  mrId: string,
  scope: CommentsScope = DEFAULT_COMMENTS_SCOPE,
  paging: ListParams = {},
): Promise<CommentsPageResult> {
  try {
    const data = await apiFetch<CommentListResult>(commentsPath(slug, mrId, scope, paging));
    return { kind: "ok", data };
  } catch (error) {
    if (!(error instanceof ApiError)) {
      throw error;
    }
    return { kind: "failure", error };
  }
}
