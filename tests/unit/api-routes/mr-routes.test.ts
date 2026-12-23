import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createAuthContext, createCsrfToken, SESSION_COOKIE_NAME } from "@server/auth";
import { ERROR_CODES } from "@server/http";
import type { Database } from "@server/repositories";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { POST as createMrRoute } from "../../../app/api/projects/[slug]/merge-requests/route";
import { POST as assignMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/assign/route";
import { POST as rejectAssignmentRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/reject-assignment/route";
import { POST as requestChangesRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/request-changes/route";
import { POST as resubmitMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/resubmit/route";
import { POST as approveMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/approve/route";
import { POST as resolveConflictRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/resolve-conflict/route";
import { POST as mergeMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/merge/route";
import { POST as closeMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/close/route";
import { POST as withdrawMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/withdraw/route";
import { POST as unassignMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/unassign/route";
import { POST as returnMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/return/route";
import { POST as addCollaboratorRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/collaborators/route";
import { DELETE as removeCollaboratorRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/collaborators/[userId]/route";

const FUTURE = new Date("2099-01-01T00:00:00.000Z");
const SESSION_TOKEN = "unit-mr-route-session-token";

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
    id: "unit-mr-session-id",
    userId: "unit-mr-user-id",
    tokenHash: "unit-mr-token-hash",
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

interface WriteRequestOptions {
  readonly method: "POST" | "DELETE";
  readonly path: string;
  readonly requestId: string;
  readonly cookie?: string;
  readonly csrfToken?: string;
  readonly body?: unknown;
}

function writeRequest(options: WriteRequestOptions): Request {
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
    method: options.method,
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
  expect(response.headers.get("Set-Cookie")).toBeNull();
  expect(Object.keys(body)).toEqual(["error"]);
  expect(Object.keys(body.error)).toEqual(["code", "message", "requestId"]);
  expect(body.error["code"]).toBe(code);
  expect(body.error["requestId"]).toBe(requestId);
  expect(typeof body.error["message"]).toBe("string");
  expect(body.error["message"]).not.toBe("");
}

const CREATE_BODY = { branch_id: "br-1" };
const ASSIGN_BODY = { assignee_id: "user-2" };
const MERGE_BODY = { expected_main_revision_token: "tok-1", client_request_id: "req-1" };
const COLLABORATOR_BODY = { user_id: "user-2" };

interface EndpointCall {
  readonly name: string;
  readonly method: "POST" | "DELETE";
  readonly path: string;
  readonly body?: unknown;
  readonly params: Record<string, string>;
  call: (request: Request) => Promise<Response>;
}

function mrEndpointCalls(): readonly EndpointCall[] {
  return [
    {
      name: "create mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests",
      body: CREATE_BODY,
      params: { slug: "demo" },
      call: (request) => createMrRoute(request, { params: Promise.resolve({ slug: "demo" }) }),
    },
    {
      name: "assign mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/assign",
      body: ASSIGN_BODY,
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        assignMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "reject assignment",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/reject-assignment",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        rejectAssignmentRoute(request, {
          params: Promise.resolve({ slug: "demo", mrId: "mr-1" }),
        }),
    },
    {
      name: "request changes",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/request-changes",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        requestChangesRoute(request, {
          params: Promise.resolve({ slug: "demo", mrId: "mr-1" }),
        }),
    },
    {
      name: "resubmit mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/resubmit",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        resubmitMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "approve mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/approve",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        approveMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "resolve conflict",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/resolve-conflict",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        resolveConflictRoute(request, {
          params: Promise.resolve({ slug: "demo", mrId: "mr-1" }),
        }),
    },
    {
      name: "merge mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/merge",
      body: MERGE_BODY,
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        mergeMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "close mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/close",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        closeMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "withdraw mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/withdraw",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        withdrawMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "unassign mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/unassign",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        unassignMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "return mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/return",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        returnMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "add collaborator",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/collaborators",
      body: COLLABORATOR_BODY,
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        addCollaboratorRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "remove collaborator",
      method: "DELETE",
      path: "/api/projects/demo/merge-requests/mr-1/collaborators/user-2",
      params: { slug: "demo", mrId: "mr-1", userId: "user-2" },
      call: (request) =>
        removeCollaboratorRoute(request, {
          params: Promise.resolve({ slug: "demo", mrId: "mr-1", userId: "user-2" }),
        }),
    },
  ];
}

describe("MR 写路由：未登录返回 401 unauthenticated", () => {
  afterEach(() => setAuthRuntime(null));

  it.each(mrEndpointCalls().map((item) => [item.name, item] as const))(
    "%s：无会话 Cookie",
    async (_name, endpoint) => {
      const request = writeRequest({
        method: endpoint.method,
        path: endpoint.path,
        requestId: "rid-mr-anon",
        ...(endpoint.body === undefined ? {} : { body: endpoint.body }),
      });
      const response = await endpoint.call(request);
      await expectError(response, 401, ERROR_CODES.unauthenticated, "rid-mr-anon");
    },
  );
});

describe("MR 写路由：CSRF 校验失败返回 403 forbidden", () => {
  let session: SessionFixture;

  beforeEach(() => {
    session = installFakeSession();
  });

  afterEach(() => setAuthRuntime(null));

  it.each(mrEndpointCalls().map((item) => [item.name, item] as const))(
    "%s：有会话但缺 X-CSRF-Token",
    async (_name, endpoint) => {
      const request = writeRequest({
        method: endpoint.method,
        path: endpoint.path,
        requestId: "rid-mr-no-csrf",
        cookie: session.cookie,
        ...(endpoint.body === undefined ? {} : { body: endpoint.body }),
      });
      const response = await endpoint.call(request);
      await expectError(response, 403, ERROR_CODES.forbidden, "rid-mr-no-csrf");
    },
  );

  it("CSRF 令牌不匹配同样 403 forbidden", async () => {
    const request = writeRequest({
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/approve",
      requestId: "rid-mr-bad-csrf",
      cookie: session.cookie,
      csrfToken: "wrong-csrf-token",
    });
    const response = await approveMrRoute(request, {
      params: Promise.resolve({ slug: "demo", mrId: "mr-1" }),
    });
    await expectError(response, 403, ERROR_CODES.forbidden, "rid-mr-bad-csrf");
  });
});

describe("MR 写路由：路径与载荷校验返回 invalid_request", () => {
  let session: SessionFixture;

  beforeEach(() => {
    session = installFakeSession();
  });

  afterEach(() => setAuthRuntime(null));

  function requestFor(method: "POST" | "DELETE", path: string, body?: unknown): Request {
    return writeRequest({
      method,
      path,
      requestId: "rid-mr-invalid",
      cookie: session.cookie,
      csrfToken: session.csrfToken,
      ...(body === undefined ? {} : { body }),
    });
  }

  it("创建 MR：缺 branch_id、类型非法、未知字段均 400 invalid_request", async () => {
    for (const body of [
      {},
      { branch_id: "" },
      { branch_id: 7 },
      { branch_id: "br-1", status: "merged" },
    ]) {
      const response = await createMrRoute(
        requestFor("POST", "/api/projects/demo/merge-requests", body),
        { params: Promise.resolve({ slug: "demo" }) },
      );
      await expectError(response, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
    }
  });

  it("指派：缺 assignee_id 与未知字段均 400 invalid_request", async () => {
    for (const body of [{}, { assignee_id: "" }, { assignee_id: "u-2", role: "REVIEWER" }]) {
      const response = await assignMrRoute(
        requestFor("POST", "/api/projects/demo/merge-requests/mr-1/assign", body),
        { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) },
      );
      await expectError(response, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
    }
  });

  it("无 body 动作：多余字段与 null 均 400 invalid_request", async () => {
    for (const body of [{ close_reason: "owner_closed" }, null]) {
      const response = await closeMrRoute(
        requestFor("POST", "/api/projects/demo/merge-requests/mr-1/close", body),
        { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) },
      );
      await expectError(response, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
    }
  });

  it("合并：缺 token 返回 400 missing_revision，其余形状错误返回 invalid_request", async () => {
    const missingToken = await mergeMrRoute(
      requestFor("POST", "/api/projects/demo/merge-requests/mr-1/merge", {
        client_request_id: "req-1",
      }),
      { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) },
    );
    await expectError(missingToken, 400, ERROR_CODES.missing_revision, "rid-mr-invalid");

    const missingBody = await mergeMrRoute(
      requestFor("POST", "/api/projects/demo/merge-requests/mr-1/merge"),
      { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) },
    );
    await expectError(missingBody, 400, ERROR_CODES.missing_revision, "rid-mr-invalid");

    for (const body of [
      { expected_main_revision_token: "tok-1" },
      { expected_main_revision_token: "", client_request_id: "req-1" },
      { expected_main_revision_token: "tok-1", client_request_id: "req-1", extra: 1 },
      { expected_main_revision_token: 42, client_request_id: "req-1" },
    ]) {
      const response = await mergeMrRoute(
        requestFor("POST", "/api/projects/demo/merge-requests/mr-1/merge", body),
        { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) },
      );
      await expectError(response, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
    }
  });

  it("协作者增删：缺 user_id、未知字段、路径与 body 不一致均 400 invalid_request", async () => {
    for (const body of [{}, { user_id: "" }, { user_id: "u-2", extra: "spoof" }]) {
      const response = await addCollaboratorRoute(
        requestFor("POST", "/api/projects/demo/merge-requests/mr-1/collaborators", body),
        { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) },
      );
      await expectError(response, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
    }

    const mismatch = await removeCollaboratorRoute(
      requestFor("DELETE", "/api/projects/demo/merge-requests/mr-1/collaborators/user-2", {
        user_id: "user-9",
      }),
      { params: Promise.resolve({ slug: "demo", mrId: "mr-1", userId: "user-2" }) },
    );
    await expectError(mismatch, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
  });

  it("非法 slug、mrId、userId 与未知查询参数均 400 invalid_request", async () => {
    const badSlug = await createMrRoute(
      requestFor("POST", "/api/projects/bad%20slug/merge-requests", CREATE_BODY),
      { params: Promise.resolve({ slug: "bad slug" }) },
    );
    await expectError(badSlug, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");

    const longId = "x".repeat(129);
    const badIdParams = { slug: "demo", mrId: longId };
    const badPathPrefix = "/api/projects/demo/merge-requests/bad";
    const badMrIdRequests: Promise<Response>[] = [
      assignMrRoute(requestFor("POST", `${badPathPrefix}/assign`, ASSIGN_BODY), {
        params: Promise.resolve(badIdParams),
      }),
      rejectAssignmentRoute(requestFor("POST", `${badPathPrefix}/reject-assignment`), {
        params: Promise.resolve(badIdParams),
      }),
      requestChangesRoute(requestFor("POST", `${badPathPrefix}/request-changes`), {
        params: Promise.resolve(badIdParams),
      }),
      resubmitMrRoute(requestFor("POST", `${badPathPrefix}/resubmit`), {
        params: Promise.resolve(badIdParams),
      }),
      approveMrRoute(requestFor("POST", `${badPathPrefix}/approve`), {
        params: Promise.resolve(badIdParams),
      }),
      resolveConflictRoute(requestFor("POST", `${badPathPrefix}/resolve-conflict`), {
        params: Promise.resolve(badIdParams),
      }),
      mergeMrRoute(requestFor("POST", `${badPathPrefix}/merge`, MERGE_BODY), {
        params: Promise.resolve(badIdParams),
      }),
      closeMrRoute(requestFor("POST", `${badPathPrefix}/close`), {
        params: Promise.resolve(badIdParams),
      }),
      withdrawMrRoute(requestFor("POST", `${badPathPrefix}/withdraw`), {
        params: Promise.resolve(badIdParams),
      }),
      unassignMrRoute(requestFor("POST", `${badPathPrefix}/unassign`), {
        params: Promise.resolve(badIdParams),
      }),
      returnMrRoute(requestFor("POST", `${badPathPrefix}/return`), {
        params: Promise.resolve(badIdParams),
      }),
      addCollaboratorRoute(
        requestFor("POST", `${badPathPrefix}/collaborators`, COLLABORATOR_BODY),
        {
          params: Promise.resolve(badIdParams),
        },
      ),
      removeCollaboratorRoute(requestFor("DELETE", `${badPathPrefix}/collaborators/user-2`), {
        params: Promise.resolve({ ...badIdParams, userId: "user-2" }),
      }),
    ];
    for (const response of await Promise.all(badMrIdRequests)) {
      await expectError(response, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
    }

    const badUserId = await removeCollaboratorRoute(
      requestFor("DELETE", "/api/projects/demo/merge-requests/mr-1/collaborators/bad"),
      { params: Promise.resolve({ slug: "demo", mrId: "mr-1", userId: longId }) },
    );
    await expectError(badUserId, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");

    const badQuery = await approveMrRoute(
      requestFor("POST", "/api/projects/demo/merge-requests/mr-1/approve?force=1"),
      { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) },
    );
    await expectError(badQuery, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
  });
});
