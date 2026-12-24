import { parseChangePasswordBody } from "@server/api/auth";
import { changePassword, checkCsrf, loadUsableSession } from "@server/auth";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";

import { CSRF_TOKEN_HEADER, withRequestIdLogger } from "../../_lib/auth-handlers";
import { getAuthRuntime } from "../../_lib/auth-runtime";
import { readJsonBody } from "../../_lib/json-body";
import { createApiRoute } from "../../_lib/route-handler";
import { readSessionToken } from "../../_lib/session-cookie";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 修改密码（02 §14.2、02 §14.4）。
 *
 * 校验顺序按 01 §8 写入口：未登录 401 → CSRF 403 → 请求体形状 400；
 * 当前密码错误 401 `invalid_credentials`；成功 204，不重发 Cookie（保留当前会话）。
 */
const handleChangePassword = createApiRoute(async ({ request, requestId }) => {
  const runtime = getAuthRuntime();
  const context = withRequestIdLogger(runtime.context, requestId);
  const token = readSessionToken(request);
  if (token === null) {
    throw new HttpBoundaryError(ERROR_CODES.unauthenticated);
  }
  const session = await loadUsableSession(context.db, context, token);
  if (session === null) {
    throw new HttpBoundaryError(ERROR_CODES.unauthenticated);
  }
  const csrf = checkCsrf(session.csrfTokenHash, request.headers.get(CSRF_TOKEN_HEADER));
  if (!csrf.ok) {
    throw new HttpBoundaryError(csrf.code);
  }
  const parsed = parseChangePasswordBody(await readJsonBody(request));
  if (!parsed.ok) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request);
  }
  const outcome = await changePassword(context, session.userId, {
    currentPassword: parsed.data.current_password,
    newPassword: parsed.data.new_password,
    currentSessionId: session.id,
  });
  if (!outcome.ok) {
    throw new HttpBoundaryError(outcome.code);
  }
  return { status: 204 };
});

export async function POST(request: Request): Promise<Response> {
  return handleChangePassword(request);
}
