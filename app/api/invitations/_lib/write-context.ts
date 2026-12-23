/**
 * 写路由共享的会话、CSRF 与幂等作用域解析（01 §7、02 §14.3、02 §14.4、07 §7）。
 *
 * 只组装 HTTP 边界所需信息，不承载业务规则；CSRF 比较统一走 server/auth 的
 * checkCsrf，与会话行绑定，不在路由层重写哈希比较逻辑。
 */
import { randomUUID } from "node:crypto";

import { opaqueIdSchema } from "@server/api";
import { checkCsrf, loadUsableSession } from "@server/auth";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";

import { getAuthRuntime } from "../../_lib/auth-runtime";
import { readJsonBody } from "../../_lib/json-body";
import { readSessionToken } from "../../_lib/session-cookie";

export const CSRF_TOKEN_HEADER = "X-CSRF-Token";
export const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";

export interface WriteActor {
  readonly userId: string;
}

export async function requireWriteActor(request: Request): Promise<WriteActor> {
  const token = readSessionToken(request);
  if (token === null) {
    throw new HttpBoundaryError(ERROR_CODES.unauthenticated);
  }
  const runtime = getAuthRuntime();
  const row = await loadUsableSession(runtime.context.db, runtime.context, token);
  if (row === null) {
    throw new HttpBoundaryError(ERROR_CODES.unauthenticated);
  }
  const csrf = checkCsrf(row.csrfTokenHash, request.headers.get(CSRF_TOKEN_HEADER));
  if (!csrf.ok) {
    throw new HttpBoundaryError(csrf.code);
  }
  return { userId: row.userId };
}

/**
 * 命令服务的 op_id 用于 outbox 幂等标记与重放判定；未传幂等键时按请求生成唯一值，
 * 传入时前后端可重放同一结果。作用域后缀避免同一幂等键跨端点撞到同一个标记。
 */
export function resolveOpId(request: Request, scope: string): string {
  const supplied = request.headers.get(IDEMPOTENCY_KEY_HEADER);
  if (supplied === null) {
    return `route-${randomUUID()}:${scope}`;
  }
  const parsed = opaqueIdSchema.safeParse(supplied);
  if (!parsed.success) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request, { cause: parsed.error });
  }
  return `${parsed.data}:${scope}`;
}

/** DELETE 移出成员允许空 body：无 body、Content-Length=0 或空文本视作未提供载荷。 */
export async function readOptionalJsonBody(request: Request): Promise<unknown | undefined> {
  if (request.body === null) {
    return undefined;
  }
  if (request.headers.get("content-length") === "0") {
    return undefined;
  }
  const text = await request.clone().text();
  if (text.trim() === "") {
    return undefined;
  }
  return readJsonBody(request);
}
