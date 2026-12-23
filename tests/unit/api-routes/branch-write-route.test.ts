/**
 * 创建分支与分支提交写路由的单元测试（01 §8、02 §3.1/§11）：只验 HTTP 边界，不触库。
 *
 * 守卫顺序（02 §3.1）：路径参数形状 400 → 未登录 401 → CSRF 403 → 请求体 400。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createAuthContext, createCsrfToken, SESSION_COOKIE_NAME } from "@server/auth";
import { ERROR_CODES } from "@server/http";
import type { Database } from "@server/repositories";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { POST as createBranchRoute } from "../../../app/api/projects/[slug]/branches/route";
import { POST as commitBranchRoute } from "../../../app/api/projects/[slug]/branches/[branchId]/commits/route";

const FUTURE = new Date("2099-01-01T00:00:00.000Z");
const SESSION_TOKEN = "unit-branch-session-token";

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
  readonly path: string;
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
  return new Request(`http://localhost${options.path}`, {
    method: "POST",
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

function params<P>(value: P): { readonly params: Promise<P> } {
  return { params: Promise.resolve(value) };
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

const SLUG = "unit-slug";
const BRANCH_PATH = (slug: string) => `/api/projects/${slug}/branches`;
const COMMIT_PATH = (slug: string, branchId: string) =>
  `/api/projects/${slug}/branches/${branchId}/commits`;

describe("分支写路由单元测试", () => {
  let session: SessionFixture;

  beforeEach(() => {
    session = installFakeSession();
  });

  afterEach(() => {
    setAuthRuntime(null);
  });

  describe("POST /api/projects/[slug]/branches", () => {
    it("未登录返回 401 unauthenticated", async () => {
      const requestId = "unit-branch-unauth";
      const response = await createBranchRoute(
        postRequest({ path: BRANCH_PATH(SLUG), requestId, body: { name: "分支" } }),
        params({ slug: SLUG }),
      );
      await expectError(response, 401, ERROR_CODES.unauthenticated, requestId);
    });

    it("已登录但缺 CSRF 返回 403 forbidden", async () => {
      const requestId = "unit-branch-nocsrf";
      const response = await createBranchRoute(
        postRequest({
          path: BRANCH_PATH(SLUG),
          requestId,
          cookie: session.cookie,
          body: { name: "分支" },
        }),
        params({ slug: SLUG }),
      );
      await expectError(response, 403, ERROR_CODES.forbidden, requestId);
    });

    it("slug 形状非法返回 400 invalid_request", async () => {
      const requestId = "unit-branch-badslug";
      const response = await createBranchRoute(
        postRequest({
          path: BRANCH_PATH("bad slug"),
          requestId,
          cookie: session.cookie,
          csrfToken: session.csrfToken,
          body: { name: "分支" },
        }),
        params({ slug: "bad slug" }),
      );
      await expectError(response, 400, ERROR_CODES.invalid_request, requestId);
    });

    it("查询参数存在返回 400 invalid_request", async () => {
      const requestId = "unit-branch-query";
      const response = await createBranchRoute(
        postRequest({
          path: `${BRANCH_PATH(SLUG)}?x=1`,
          requestId,
          cookie: session.cookie,
          csrfToken: session.csrfToken,
          body: { name: "分支" },
        }),
        params({ slug: SLUG }),
      );
      await expectError(response, 400, ERROR_CODES.invalid_request, requestId);
    });

    it("请求体非法返回 400 invalid_request（在触库前拦截）", async () => {
      const cases: unknown[] = [
        {},
        { name: "" },
        { name: "a".repeat(129) },
        { name: "含\u0001控制符" },
        { name: "分支", extra: 1 },
      ];
      for (const body of cases) {
        const requestId = "unit-branch-badbody";
        const response = await createBranchRoute(
          postRequest({
            path: BRANCH_PATH(SLUG),
            requestId,
            cookie: session.cookie,
            csrfToken: session.csrfToken,
            body,
          }),
          params({ slug: SLUG }),
        );
        await expectError(response, 400, ERROR_CODES.invalid_request, requestId);
      }
    });
  });

  describe("POST /api/projects/[slug]/branches/[branchId]/commits", () => {
    it("未登录返回 401 unauthenticated", async () => {
      const requestId = "unit-commit-unauth";
      const response = await commitBranchRoute(
        postRequest({
          path: COMMIT_PATH(SLUG, "branch-1"),
          requestId,
          body: { paragraphs: [] },
        }),
        params({ slug: SLUG, branchId: "branch-1" }),
      );
      await expectError(response, 401, ERROR_CODES.unauthenticated, requestId);
    });

    it("已登录但缺 CSRF 返回 403 forbidden", async () => {
      const requestId = "unit-commit-nocsrf";
      const response = await commitBranchRoute(
        postRequest({
          path: COMMIT_PATH(SLUG, "branch-1"),
          requestId,
          cookie: session.cookie,
          body: { paragraphs: [] },
        }),
        params({ slug: SLUG, branchId: "branch-1" }),
      );
      await expectError(response, 403, ERROR_CODES.forbidden, requestId);
    });

    it("branchId 形状非法返回 400 invalid_request", async () => {
      const requestId = "unit-commit-badbranch";
      const response = await commitBranchRoute(
        postRequest({
          path: COMMIT_PATH(SLUG, "bad"),
          requestId,
          cookie: session.cookie,
          csrfToken: session.csrfToken,
          body: { paragraphs: [] },
        }),
        params({ slug: SLUG, branchId: "含\u0001控制符" }),
      );
      await expectError(response, 400, ERROR_CODES.invalid_request, requestId);
    });

    it("查询参数存在返回 400 invalid_request", async () => {
      const requestId = "unit-commit-query";
      const response = await commitBranchRoute(
        postRequest({
          path: `${COMMIT_PATH(SLUG, "branch-1")}?x=1`,
          requestId,
          cookie: session.cookie,
          csrfToken: session.csrfToken,
          body: { paragraphs: [] },
        }),
        params({ slug: SLUG, branchId: "branch-1" }),
      );
      await expectError(response, 400, ERROR_CODES.invalid_request, requestId);
    });

    it("请求体非法返回 400 invalid_request（在触库前拦截）", async () => {
      const cases: unknown[] = [
        {},
        { paragraphs: "not-array" },
        { paragraphs: [{ content: "缺 paragraph_id" }] },
        { paragraphs: [{ paragraph_id: 1, content: "类型错" }] },
        { paragraphs: [{ paragraph_id: "p1", content: "多余", extra: 1 }] },
        {
          paragraphs: [
            { paragraph_id: "p1", content: "甲" },
            { paragraph_id: "p1", content: "乙" },
          ],
        },
      ];
      for (const body of cases) {
        const requestId = "unit-commit-badbody";
        const response = await commitBranchRoute(
          postRequest({
            path: COMMIT_PATH(SLUG, "branch-1"),
            requestId,
            cookie: session.cookie,
            csrfToken: session.csrfToken,
            body,
          }),
          params({ slug: SLUG, branchId: "branch-1" }),
        );
        await expectError(response, 400, ERROR_CODES.invalid_request, requestId);
      }
    });
  });
});
