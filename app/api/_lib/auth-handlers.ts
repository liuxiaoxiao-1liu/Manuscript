/**
 * 认证接口的入口动作（02 §14、07 §3）。
 *
 * 只做参数解析、调用 server/auth、组装响应与 Cookie；业务规则不在本层复制。
 */
import { parseLoginBody, parseRegisterBody } from "@server/api/auth";
import {
  displayNameFromEmail,
  getCurrentSession,
  login,
  logout,
  normalizeEmail,
  register,
  type AuthContext,
} from "@server/auth";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { findUserById } from "@server/repositories/users";

import { getAuthRuntime } from "./auth-runtime";
import { readJsonBody } from "./json-body";
import { createApiRoute, type ApiRouteResult } from "./route-handler";
import { expireSessionCookie, issueSessionCookie, readSessionToken } from "./session-cookie";

export const CSRF_TOKEN_HEADER = "X-CSRF-Token";

const FORWARDED_FOR_HEADER = "x-forwarded-for";
const REAL_IP_HEADER = "x-real-ip";
const UNKNOWN_SOURCE_IP = "unknown";
const SOURCE_IP_MAX_LENGTH = 128;
const SOURCE_IP_PATTERN = /^[A-Za-z0-9._:-]+$/;

function resolveSourceIp(request: Request, trustedProxyHops: number): string {
  // 02 §14.5：只信任代理链最右侧写入的地址，禁止取首项（客户端可伪造首项绕过限流）。
  const chain =
    request.headers
      .get(FORWARDED_FOR_HEADER)
      ?.split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry !== "") ?? [];
  let candidate = "";
  if (trustedProxyHops > 0 && chain.length > 0) {
    const index = Math.max(0, chain.length - trustedProxyHops);
    candidate = chain[index] ?? "";
  }
  if (candidate === "") {
    candidate = request.headers.get(REAL_IP_HEADER)?.trim() ?? "";
  }
  if (
    candidate === "" ||
    candidate.length > SOURCE_IP_MAX_LENGTH ||
    !SOURCE_IP_PATTERN.test(candidate)
  ) {
    return UNKNOWN_SOURCE_IP;
  }
  return candidate;
}

function sessionBody(userId: string, displayName: string, csrfToken: string) {
  return { user_id: userId, display_name: displayName, csrf_token: csrfToken };
}

// 07 §4：同一请求的日志与错误体共用 requestId，认证服务的业务日志也注入该字段。
export function withRequestIdLogger(context: AuthContext, requestId: string): AuthContext {
  const wrap =
    (emit: (message: string, fields?: Record<string, unknown>) => void) =>
    (message: string, fields?: Record<string, unknown>): void =>
      emit(message, { ...fields, requestId });
  return {
    ...context,
    logger: {
      debug: wrap(context.logger.debug),
      info: wrap(context.logger.info),
      warn: wrap(context.logger.warn),
      error: wrap(context.logger.error),
    },
  };
}

async function registerAction(request: Request, requestId: string): Promise<ApiRouteResult> {
  const runtime = getAuthRuntime();
  const context = withRequestIdLogger(runtime.context, requestId);
  const parsed = parseRegisterBody(await readJsonBody(request));
  if (!parsed.ok) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request);
  }
  // 02 §14.1：显示名由服务层按规范化邮箱派生，客户端 display_name 只做严格形状校验；
  // 响应直接使用同一派生规则，不再额外查一次用户表。
  const outcome = await register(context, {
    email: parsed.data.email,
    password: parsed.data.password,
    sourceIp: resolveSourceIp(request, runtime.trustedProxyHops ?? 1),
  });
  if (!outcome.ok) {
    throw new HttpBoundaryError(outcome.code);
  }
  const issued = outcome.value;
  const displayName = displayNameFromEmail(normalizeEmail(parsed.data.email));
  const cookie = issueSessionCookie(issued.sessionToken, issued.expiresAt, context.clock(), {
    secure: runtime.secureCookies,
  });
  return {
    status: 200,
    body: sessionBody(issued.userId, displayName, issued.csrfToken),
    headers: { "Set-Cookie": cookie },
  };
}

async function loginAction(request: Request, requestId: string): Promise<ApiRouteResult> {
  const runtime = getAuthRuntime();
  const context = withRequestIdLogger(runtime.context, requestId);
  const parsed = parseLoginBody(await readJsonBody(request));
  if (!parsed.ok) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request);
  }
  const outcome = await login(context, {
    email: parsed.data.email,
    password: parsed.data.password,
    sourceIp: resolveSourceIp(request, runtime.trustedProxyHops ?? 1),
  });
  if (!outcome.ok) {
    throw new HttpBoundaryError(outcome.code);
  }
  const issued = outcome.value;
  const displayName = displayNameFromEmail(normalizeEmail(parsed.data.email));
  const cookie = issueSessionCookie(issued.sessionToken, issued.expiresAt, context.clock(), {
    secure: runtime.secureCookies,
  });
  return {
    status: 200,
    body: sessionBody(issued.userId, displayName, issued.csrfToken),
    headers: { "Set-Cookie": cookie },
  };
}

async function sessionAction(request: Request, requestId: string): Promise<ApiRouteResult> {
  const runtime = getAuthRuntime();
  const outcome = await getCurrentSession(withRequestIdLogger(runtime.context, requestId), {
    token: readSessionToken(request),
  });
  if (!outcome.ok) {
    throw new HttpBoundaryError(outcome.code);
  }
  const user = await findUserById(runtime.context.db, outcome.value.userId);
  if (user === null) {
    throw new HttpBoundaryError(ERROR_CODES.unauthenticated);
  }
  return {
    status: 200,
    body: sessionBody(outcome.value.userId, user.displayName, outcome.value.csrfToken),
  };
}

async function logoutAction(request: Request, requestId: string): Promise<ApiRouteResult> {
  const runtime = getAuthRuntime();
  const outcome = await logout(withRequestIdLogger(runtime.context, requestId), {
    token: readSessionToken(request),
    csrfToken: request.headers.get(CSRF_TOKEN_HEADER),
  });
  if (!outcome.ok) {
    throw new HttpBoundaryError(outcome.code);
  }
  return {
    status: 204,
    headers: { "Set-Cookie": expireSessionCookie({ secure: runtime.secureCookies }) },
  };
}

export const handleRegister = createApiRoute(({ request, requestId }) =>
  registerAction(request, requestId),
);
export const handleLogin = createApiRoute(({ request, requestId }) =>
  loginAction(request, requestId),
);
export const handleSession = createApiRoute(({ request, requestId }) =>
  sessionAction(request, requestId),
);
export const handleLogout = createApiRoute(({ request, requestId }) =>
  logoutAction(request, requestId),
);
