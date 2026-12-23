/**
 * 写路由集成测试共享装配（07 §10：真实库、唯一前缀造数、用例内清理）。
 */
import { expect } from "vitest";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

import { like } from "drizzle-orm";

import { sessions } from "@db/schema";
import {
  SESSION_COOKIE_NAME,
  createAuthConfig,
  createAuthContext,
  issueSession,
  type AuthContext,
} from "@server/auth";
import type { Database } from "@server/repositories";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { cleanupCommandPrefix } from "../commands-membership/support/fixtures";

const silentLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export interface AuthHeaders {
  readonly cookie: string;
  readonly csrfToken: string;
}

export function installWriteRuntime(db: Database): AuthContext {
  const config = createAuthConfig({ password: { memoryCost: 19_456, timeCost: 2 } });
  const context = createAuthContext({ db, config, logger: silentLogger });
  setAuthRuntime({ context, secureCookies: false });
  return context;
}

export async function authFor(context: AuthContext, userId: string): Promise<AuthHeaders> {
  const issued = await issueSession(context, { userId });
  return {
    cookie: `${SESSION_COOKIE_NAME}=${issued.sessionToken}`,
    csrfToken: issued.csrfToken,
  };
}

export async function cleanupWritePrefix(db: Database, prefix: string): Promise<void> {
  await db.delete(sessions).where(like(sessions.userId, `${prefix}%`));
  await cleanupCommandPrefix(db, prefix);
}

export interface WriteRequestOptions {
  readonly method: "POST" | "PATCH" | "DELETE";
  readonly path: string;
  readonly requestId: string;
  readonly auth?: AuthHeaders;
  readonly body?: unknown;
  readonly idempotencyKey?: string;
}

export function writeRequest(options: WriteRequestOptions): Request {
  const headers: Record<string, string> = { "X-Request-Id": options.requestId };
  if (options.auth !== undefined) {
    headers["Cookie"] = options.auth.cookie;
    headers["X-CSRF-Token"] = options.auth.csrfToken;
  }
  if (options.idempotencyKey !== undefined) {
    headers["Idempotency-Key"] = options.idempotencyKey;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  return new Request(`http://localhost${options.path}`, {
    method: options.method,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

export function paramsOf<P>(params: P): { readonly params: Promise<P> } {
  return { params: Promise.resolve(params) };
}

export async function expectWriteError(
  response: Response,
  status: number,
  code: string,
  requestId: string,
): Promise<{ readonly code: string; readonly requestId: string }> {
  const body = (await response.json()) as { error: Record<string, unknown> };
  expect(response.status).toBe(status);
  expect(response.headers.get("X-Request-Id")).toBe(requestId);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("Set-Cookie")).toBeNull();
  expect(Object.keys(body)).toEqual(["error"]);
  expect(Object.keys(body.error)).toEqual(["code", "message", "requestId"]);
  expect(body.error["code"]).toBe(code);
  expect(body.error["requestId"]).toBe(requestId);
  expect(typeof body.error["message"]).toBe("string");
  expect(body.error["message"]).not.toBe("");
  return { code: String(body.error["code"]), requestId: String(body.error["requestId"]) };
}

export function expectWriteHeaders(response: Response, requestId: string): void {
  expect(response.headers.get("X-Request-Id")).toBe(requestId);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
}

export function sortedKeys(record: Record<string, unknown>): string[] {
  return Object.keys(record).sort();
}
