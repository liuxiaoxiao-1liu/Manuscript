/**
 * 认证接口的入口动作（02 §14、07 §3）。
 *
 * 只做参数解析、调用 server/auth、组装响应与 Cookie；业务规则不在本层复制。
 */
import { parseLoginBody, parseRegisterBody } from "@server/api/auth";
import { getCurrentSession, login, logout, register, type AuthContext } from "@server/auth";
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

function resolveSourceIp(request: Request): string {
  const forwarded = request.headers.get(FORWARDED_FOR_HEADER)?.split(",")[0]?.trim();
  const realIp = request.headers.get(REAL_IP_HEADER)?.trim();
  const candidate = forwarded !== undefined && forwarded !== "" ? forwarded : (realIp ?? "");
  if (
    candidate === "" ||
    candidate.length > SOURCE_IP_MAX_LENGTH ||
    !SOURCE_IP_PATTERN.test(candidate)
  ) {
    return UNKNOWN_SOURCE_IP;
  }
  return candidate;
}

async function requireDisplayName(context: AuthContext, userId: string): Promise<string> {
  const user = await findUserById(context.db, userId);
  if (user === null) {
    throw new Error("认证会话指向不存在的用户");
  }
  return user.displayName;
}

function sessionBody(userId: string, displayName: string, csrfToken: string) {
  return { user_id: userId, display_name: displayName, csrf_token: csrfToken };
}

async function registerAction(request: Request): Promise<ApiRouteResult> {
  const runtime = getAuthRuntime();
  const parsed = parseRegisterBody(await readJsonBody(request));
  if (!parsed.ok) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request);
  }
  // 02 §14.1：显示名由服务层按规范化邮箱派生，客户端 display_name 只做严格形状校验。
  const outcome = await register(runtime.context, {
    email: parsed.data.email,
    password: parsed.data.password,
    sourceIp: resolveSourceIp(request),
  });
  if (!outcome.ok) {
    throw new HttpBoundaryError(outcome.code);
  }
  const issued = outcome.value;
  const displayName = await requireDisplayName(runtime.context, issued.userId);
  const cookie = issueSessionCookie(
    issued.sessionToken,
    issued.expiresAt,
    runtime.context.clock(),
    { secure: runtime.secureCookies },
  );
  return {
    status: 200,
    body: sessionBody(issued.userId, displayName, issued.csrfToken),
    headers: { "Set-Cookie": cookie },
  };
}

async function loginAction(request: Request): Promise<ApiRouteResult> {
  const runtime = getAuthRuntime();
  const parsed = parseLoginBody(await readJsonBody(request));
  if (!parsed.ok) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request);
  }
  const outcome = await login(runtime.context, {
    email: parsed.data.email,
    password: parsed.data.password,
    sourceIp: resolveSourceIp(request),
  });
  if (!outcome.ok) {
    throw new HttpBoundaryError(outcome.code);
  }
  const issued = outcome.value;
  const displayName = await requireDisplayName(runtime.context, issued.userId);
  const cookie = issueSessionCookie(
    issued.sessionToken,
    issued.expiresAt,
    runtime.context.clock(),
    { secure: runtime.secureCookies },
  );
  return {
    status: 200,
    body: sessionBody(issued.userId, displayName, issued.csrfToken),
    headers: { "Set-Cookie": cookie },
  };
}

async function sessionAction(request: Request): Promise<ApiRouteResult> {
  const runtime = getAuthRuntime();
  const outcome = await getCurrentSession(runtime.context, {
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

async function logoutAction(request: Request): Promise<ApiRouteResult> {
  const runtime = getAuthRuntime();
  const outcome = await logout(runtime.context, {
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

export const handleRegister = createApiRoute(({ request }) => registerAction(request));
export const handleLogin = createApiRoute(({ request }) => loginAction(request));
export const handleSession = createApiRoute(({ request }) => sessionAction(request));
export const handleLogout = createApiRoute(({ request }) => logoutAction(request));
