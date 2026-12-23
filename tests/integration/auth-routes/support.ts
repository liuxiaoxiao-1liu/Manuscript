import { expect } from "vitest";

import type { ErrorCode } from "@contracts/enums";
import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { createAuthConfig, createAuthContext } from "@server/auth";
import type { Logger } from "@server/observability/logger";
import type { Database } from "@server/repositories";

export const PASSWORD = "correct horse battery";
export const SESSION_COOKIE_KEY = "ms_session";

export const silentLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export interface RuntimeOptions {
  readonly secureCookies?: boolean;
  readonly registerIpAttempts?: number;
  readonly loginIpAttempts?: number;
  readonly loginEmailFailures?: number;
}

export function installAuthRuntime(db: Database, options: RuntimeOptions = {}): void {
  const rateLimit = {
    ...(options.registerIpAttempts === undefined
      ? {}
      : { registerIpAttempts: options.registerIpAttempts }),
    ...(options.loginIpAttempts === undefined ? {} : { loginIpAttempts: options.loginIpAttempts }),
    ...(options.loginEmailFailures === undefined
      ? {}
      : { loginEmailFailures: options.loginEmailFailures }),
  };
  const config = createAuthConfig({
    // 路由测试只验 HTTP 边界，降低 Argon2 成本；默认参数由 server/auth 单测覆盖。
    password: { memoryCost: 19_456, timeCost: 2 },
    ...(Object.keys(rateLimit).length === 0 ? {} : { rateLimit }),
  });
  const context = createAuthContext({ db, config, logger: silentLogger });
  setAuthRuntime({ context, secureCookies: options.secureCookies ?? false });
}

export function postJsonRequest(
  path: string,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
): Request {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

export function postRawRequest(
  path: string,
  body: string,
  headers: Readonly<Record<string, string>> = {},
): Request {
  return new Request(`http://localhost${path}`, { method: "POST", headers: { ...headers }, body });
}

export function getSessionRequest(headers: Readonly<Record<string, string>> = {}): Request {
  return new Request("http://localhost/api/auth/session", {
    method: "GET",
    headers: { ...headers },
  });
}

export function logoutRequest(headers: Readonly<Record<string, string>> = {}): Request {
  return new Request("http://localhost/api/auth/logout", {
    method: "POST",
    headers: { ...headers },
  });
}

export interface SessionBody {
  readonly user_id: string;
  readonly display_name: string;
  readonly csrf_token: string;
}

export interface ParsedSetCookie {
  readonly name: string;
  readonly value: string;
  readonly attributes: ReadonlyMap<string, string>;
}

export function requireSetCookie(response: Response): string {
  const header = response.headers.get("set-cookie");
  if (header === null) {
    throw new Error("响应缺少 Set-Cookie");
  }
  return header;
}

export function parseSetCookie(header: string): ParsedSetCookie {
  const segments = header
    .split(";")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  const pair = segments[0];
  if (pair === undefined) {
    throw new Error(`Set-Cookie 为空：${header}`);
  }
  const separator = pair.indexOf("=");
  if (separator < 0) {
    throw new Error(`Set-Cookie 缺少等号：${pair}`);
  }
  const attributes = new Map<string, string>();
  for (const segment of segments.slice(1)) {
    const eq = segment.indexOf("=");
    if (eq < 0) {
      attributes.set(segment.toLowerCase(), "");
    } else {
      attributes.set(segment.slice(0, eq).trim().toLowerCase(), segment.slice(eq + 1).trim());
    }
  }
  return {
    name: pair.slice(0, separator).trim(),
    value: pair.slice(separator + 1).trim(),
    attributes,
  };
}

export function expectActiveSessionCookie(
  header: string,
  options: { readonly secure: boolean },
): ParsedSetCookie {
  const cookie = parseSetCookie(header);
  const maxAge = Number(cookie.attributes.get("max-age"));

  expect(cookie.name).toBe(SESSION_COOKIE_KEY);
  expect(cookie.value).not.toBe("");
  expect(cookie.attributes.get("path")).toBe("/");
  expect(cookie.attributes.has("httponly")).toBe(true);
  expect(cookie.attributes.get("samesite")).toBe("Lax");
  expect(cookie.attributes.has("domain")).toBe(false);
  expect(cookie.attributes.has("secure")).toBe(options.secure);
  expect(Number.isInteger(maxAge)).toBe(true);
  expect(maxAge).toBeGreaterThan(0);
  expect(maxAge).toBeLessThanOrEqual(30 * 24 * 60 * 60);
  expect(maxAge).toBeGreaterThan(30 * 24 * 60 * 60 - 300);
  return cookie;
}

export function expectExpiredSessionCookie(header: string, options: { readonly secure: boolean }) {
  const cookie = parseSetCookie(header);

  expect(cookie.name).toBe(SESSION_COOKIE_KEY);
  expect(cookie.value).toBe("");
  expect(cookie.attributes.get("path")).toBe("/");
  expect(cookie.attributes.has("httponly")).toBe(true);
  expect(cookie.attributes.get("samesite")).toBe("Lax");
  expect(cookie.attributes.get("max-age")).toBe("0");
  expect(cookie.attributes.has("domain")).toBe(false);
  expect(cookie.attributes.has("secure")).toBe(options.secure);
  expect(cookie.attributes.has("expires")).toBe(true);
}

export function expectCommonHeaders(response: Response, requestId?: string): string {
  const actual = response.headers.get("x-request-id");
  expect(actual).not.toBeNull();
  expect(response.headers.get("cache-control")).toContain("no-store");
  if (requestId !== undefined) {
    expect(actual).toBe(requestId);
  }
  return actual ?? "";
}

export interface ErrorPayloadShape {
  readonly code: string;
  readonly message: string;
  readonly requestId: string;
}

export async function expectErrorEnvelope(
  response: Response,
  status: number,
  code: ErrorCode,
  requestId?: string,
): Promise<ErrorPayloadShape> {
  const body = (await response.json()) as { error: Record<string, unknown> };
  const headerRequestId = expectCommonHeaders(response, requestId);

  expect(response.status).toBe(status);
  expect(Object.keys(body)).toEqual(["error"]);
  expect(Object.keys(body.error)).toEqual(["code", "message", "requestId"]);
  expect(body.error["code"]).toBe(code);
  expect(body.error["requestId"]).toBe(headerRequestId);
  expect(body.error["message"]).not.toBe("");
  expect(response.headers.get("set-cookie")).toBeNull();
  return {
    code: String(body.error["code"]),
    message: String(body.error["message"]),
    requestId: String(body.error["requestId"]),
  };
}

export function cookieHeader(cookie: ParsedSetCookie): string {
  return `${cookie.name}=${cookie.value}`;
}
