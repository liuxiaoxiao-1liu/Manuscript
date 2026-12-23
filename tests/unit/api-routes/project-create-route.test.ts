/**
 * 创建项目写路由的单元测试（01 §8、02 §3.1/§11）：只验 HTTP 边界，不触库。
 *
 * 守卫顺序（02 §3.1）：参数形状 → 未登录 401 → CSRF 403 → 请求体 400。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createAuthContext, createCsrfToken, SESSION_COOKIE_NAME } from "@server/auth";
import { ERROR_CODES } from "@server/http";
import type { Database } from "@server/repositories";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { POST as createProjectRoute } from "../../../app/api/projects/route";

const FUTURE = new Date("2099-01-01T00:00:00.000Z");
const SESSION_TOKEN = "unit-project-session-token";

const silentLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

interface SessionFixture {
  readonly cookie: string;
  readonly csrfToken: string;
}

function installFakeSession(): SessionFixture {
  const csrf = createCsrfToken();
  const row = {
    id: "unit-session-id",
    userId: "unit-user-id",
    tokenHash: "unit-token-hash",
    csrfTokenHash: csrf.digest,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    lastSeenAt: new Date("2026-01-01T00:00:00.000Z"),
    expiresAt: FUTURE,
    revokedAt: null,
  };
  const fakeDb = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [row],
        }),
      }),
    }),
  } as unknown as Database;
  const context = createAuthContext({ db: fakeDb, logger: silentLogger });
  setAuthRuntime({ context, secureCookies: false });
  return { cookie: `${SESSION_COOKIE_NAME}=${SESSION_TOKEN}`, csrfToken: csrf.token };
}

interface RequestOptions {
  readonly path?: string;
  readonly requestId: string;
  readonly cookie?: string;
  readonly csrfToken?: string;
  readonly body?: unknown;
}

function postRequest(options: RequestOptions): Request {
  const headers: Record<string, string> = { "X-Request-Id": options.requestId };
  if (options.cookie !== undefined) {
    headers["Cookie"] = options.cookie;
  }
  if (options.csrfToken !== undefined) {
    headers["X-CSRF-Token"] = options.csrfToken;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  return new Request(`http://localhost${options.path ?? "/api/projects"}`, {
    method: "POST",
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

async function expectError(
  response: Response,
  status: number,
  code: string,
  requestId: string,
): Promise<void> {
  const body = (await response.json()) as { error: Record<string, unknown> };
  expect(response.status).toBe(status);
  expect(response.headers.get("X-Request-Id")).toBe(requestId);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(Object.keys(body)).toEqual(["error"]);
  expect(Object.keys(body.error)).toEqual(["code", "message", "requestId"]);
  expect(body.error["code"]).toBe(code);
  expect(body.error["requestId"]).toBe(requestId);
}

const VALID_BODY = { slug: "unit-project", name: "单元项目" };

describe("POST /api/projects 单元测试", () => {
  let session: SessionFixture;

  beforeEach(() => {
    session = installFakeSession();
  });

  afterEach(() => {
    setAuthRuntime(null);
  });

  it("未登录返回 401 unauthenticated", async () => {
    const requestId = "unit-project-unauth";
    const response = await createProjectRoute(postRequest({ requestId, body: VALID_BODY }));
    await expectError(response, 401, ERROR_CODES.unauthenticated, requestId);
  });

  it("已登录但缺 CSRF 返回 403 forbidden", async () => {
    const requestId = "unit-project-nocsrf";
    const response = await createProjectRoute(
      postRequest({ requestId, cookie: session.cookie, body: VALID_BODY }),
    );
    await expectError(response, 403, ERROR_CODES.forbidden, requestId);
  });

  it("CSRF 令牌不匹配返回 403 forbidden", async () => {
    const requestId = "unit-project-badcsrf";
    const response = await createProjectRoute(
      postRequest({
        requestId,
        cookie: session.cookie,
        csrfToken: "wrong-token",
        body: VALID_BODY,
      }),
    );
    await expectError(response, 403, ERROR_CODES.forbidden, requestId);
  });

  it("查询参数存在返回 400 invalid_request", async () => {
    const requestId = "unit-project-query";
    const response = await createProjectRoute(
      postRequest({
        path: "/api/projects?x=1",
        requestId,
        cookie: session.cookie,
        csrfToken: session.csrfToken,
        body: VALID_BODY,
      }),
    );
    await expectError(response, 400, ERROR_CODES.invalid_request, requestId);
  });

  it("请求体非法返回 400 invalid_request（在触库前拦截）", async () => {
    const cases: unknown[] = [
      { slug: "Bad", name: "名" },
      { slug: "ok-slug", name: "   " },
      { slug: "ok-slug" },
      { slug: "ok-slug", name: "名", extra: true },
    ];
    for (const body of cases) {
      const requestId = "unit-project-badbody";
      const response = await createProjectRoute(
        postRequest({
          requestId,
          cookie: session.cookie,
          csrfToken: session.csrfToken,
          body,
        }),
      );
      await expectError(response, 400, ERROR_CODES.invalid_request, requestId);
    }
  });
});
