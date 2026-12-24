// 评论与讨论串写请求：统一收敛到 sendWriteRequest（CSRF 注入、403 重取令牌重试一次、
// 权限版本失效追踪），不再单独维护第二套发送逻辑（03-frontend §11、07 §14）。

import { sendWriteRequest } from "../write/write-client";
import type { CommentWriteSpec } from "./model";

export async function sendCommentWrite<T>(spec: CommentWriteSpec): Promise<T> {
  return sendWriteRequest<T>(spec);
}
