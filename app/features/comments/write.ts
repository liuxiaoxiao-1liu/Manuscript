// 评论与讨论串写请求的客户端发送层：复用 auth 模块的 csrfTokenStore 与统一 apiFetch。
// CSRF 令牌缺失或过期导致 403 时重新取会话令牌并重试一次（03-frontend §11、07 §14）。

import { ApiError, apiFetch } from "../../shared/api/client";
import { csrfTokenStore, readSession } from "../auth/api";
import { ERROR } from "../contracts/values";
import type { CommentWriteSpec } from "./model";

const refreshCsrf = async (): Promise<void> => {
  try {
    await readSession();
  } catch {
    // 刷新会话失败不吞掉后续写请求的错误，由写请求本身按 errorPolicy 分流（03 §11）。
  }
};

const buildInit = (spec: CommentWriteSpec): RequestInit => ({
  method: spec.method,
  ...(spec.body === null ? {} : { body: JSON.stringify(spec.body) }),
});

export async function sendCommentWrite<T>(spec: CommentWriteSpec): Promise<T> {
  if (csrfTokenStore.get() === null) {
    await refreshCsrf();
  }
  const options = { csrfTokenStore };
  const init = buildInit(spec);
  try {
    return await apiFetch<T>(spec.path, init, options);
  } catch (cause) {
    if (!(cause instanceof ApiError) || cause.code !== ERROR.forbidden) {
      throw cause;
    }
    await refreshCsrf();
    return apiFetch<T>(spec.path, init, options);
  }
}
