import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PROJECT_ROLE } from "@contracts/enums";
import { createAuthContext, createCsrfToken, SESSION_COOKIE_NAME } from "@server/auth";
import { ERROR_CODES } from "@server/http";
import type { Database } from "@server/repositories";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { POST as acceptInvitationRoute } from "../../../app/api/invitations/[token]/accept/route";
import { POST as createInvitationRoute } from "../../../app/api/projects/[slug]/invitations/route";
import { DELETE as revokeInvitationRoute } from "../../../app/api/projects/[slug]/invitations/[invitationId]/route";
import { DELETE as removeMemberRoute } from "../../../app/api/projects/[slug]/members/[userId]/route";
import { POST as transferOwnershipRoute } from "../../../app/api/projects/[slug]/ownership-transfer/route";
import { POST as leaveProjectRoute } from "../../../app/api/projects/[slug]/leave/route";

const [OWNER, AUTHOR] = PROJECT_ROLE;
const FUTURE = new Date("2099-01-01T00:00:00.000Z");
const SESSION_TOKEN = "unit-write-session-token";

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

interface ErrorEnvelopeShape {
  readonly error: Record<string, unknown>;
}

async function expectError(
  response: Response,
  status: number,
  code: string,
  requestId: string,
): Promise<void> {
  const body = (await response.json()) as ErrorEnvelopeShape;
  expect(response.status).toBe(status);
  expect(response.headers.get("X-Request-Id")).toBe(requestId);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(Object.keys(body)).toEqual(["error"]);
  expect(Object.keys(body.error)).toEqual(["code", "message", "requestId"]);
  expect(body.error["code"]).toBe(code);
  expect(body.error["requestId"]).toBe(requestId);
}

const VALID_INVITE_BODY = {
  role: AUTHOR,
  identity_type: "email",
  normalized_value: "invitee@example.test",
  expires_in_hours: 24,
};

interface EndpointCall {
  readonly name: string;
  readonly method: "POST" | "DELETE";
  readonly path: string;
  readonly body?: unknown;
  call: (request: Request) => Promise<Response>;
}

function endpointCalls(): readonly EndpointCall[] {
  return [
    {
      name: "accept invitation",
      method: "POST",
      path: "/api/invitations/token/accept",
      call: (request) =>
        acceptInvitationRoute(request, { params: Promise.resolve({ token: "token" }) }),
    },
    {
      name: "create invitation",
      method: "POST",
      path: "/api/projects/demo/invitations",
      body: VALID_INVITE_BODY,
      call: (request) =>
        createInvitationRoute(request, { params: Promise.resolve({ slug: "demo" }) }),
    },
    {
      name: "revoke invitation",
      method: "DELETE",
      path: "/api/projects/demo/invitations/inv-1",
      call: (request) =>
        revokeInvitationRoute(request, {
          params: Promise.resolve({ slug: "demo", invitationId: "inv-1" }),
        }),
    },
    {
      name: "remove member",
      method: "DELETE",
      path: "/api/projects/demo/members/user-1",
      call: (request) =>
        removeMemberRoute(request, {
          params: Promise.resolve({ slug: "demo", userId: "user-1" }),
        }),
    },
    {
      name: "transfer ownership",
      method: "POST",
      path: "/api/projects/demo/ownership-transfer",
      body: { target_user_id: "user-1" },
      call: (request) =>
        transferOwnershipRoute(request, { params: Promise.resolve({ slug: "demo" }) }),
    },
    {
      name: "leave project",
      method: "POST",
      path: "/api/projects/demo/leave",
      call: (request) => leaveProjectRoute(request, { params: Promise.resolve({ slug: "demo" }) }),
    },
  ];
}

describe("写路由：未登录返回 401 unauthenticated", () => {
  afterEach(() => setAuthRuntime(null));

  it.each(endpointCalls().map((item) => [item.name, item] as const))(
    "%s：无会话 Cookie",
    async (_name, endpoint) => {
      const request = writeRequest({
        method: endpoint.method,
        path: endpoint.path,
        requestId: "rid-write-anon",
        ...(endpoint.body === undefined ? {} : { body: endpoint.body }),
      });
      const response = await endpoint.call(request);
      await expectError(response, 401, ERROR_CODES.unauthenticated, "rid-write-anon");
    },
  );
});

describe("写路由：缺失 CSRF 令牌返回 403 forbidden", () => {
  let session: SessionFixture;

  beforeEach(() => {
    session = installFakeSession();
  });

  afterEach(() => setAuthRuntime(null));

  it.each(endpointCalls().map((item) => [item.name, item] as const))(
    "%s：有会话但无 X-CSRF-Token",
    async (_name, endpoint) => {
      const request = writeRequest({
        method: endpoint.method,
        path: endpoint.path,
        requestId: "rid-write-no-csrf",
        cookie: session.cookie,
        ...(endpoint.body === undefined ? {} : { body: endpoint.body }),
      });
      const response = await endpoint.call(request);
      await expectError(response, 403, ERROR_CODES.forbidden, "rid-write-no-csrf");
    },
  );

  it("CSRF 令牌不匹配同样 403 forbidden", async () => {
    const request = writeRequest({
      method: "POST",
      path: "/api/invitations/token/accept",
      requestId: "rid-write-bad-csrf",
      cookie: session.cookie,
      csrfToken: "wrong-csrf-token",
    });
    const response = await acceptInvitationRoute(request, {
      params: Promise.resolve({ token: "token" }),
    });
    await expectError(response, 403, ERROR_CODES.forbidden, "rid-write-bad-csrf");
  });
});

describe("写路由：路径与字段校验", () => {
  let session: SessionFixture;

  beforeEach(() => {
    session = installFakeSession();
  });

  afterEach(() => setAuthRuntime(null));

  it("创建邀请：授 OWNER 返 400 invite_role_invalid", async () => {
    const request = writeRequest({
      method: "POST",
      path: "/api/projects/demo/invitations",
      requestId: "rid-invite-owner",
      cookie: session.cookie,
      csrfToken: session.csrfToken,
      body: { ...VALID_INVITE_BODY, role: OWNER },
    });
    const response = await createInvitationRoute(request, {
      params: Promise.resolve({ slug: "demo" }),
    });
    await expectError(response, 400, ERROR_CODES.invite_role_invalid, "rid-invite-owner");
  });

  it.each([
    ["role 枚举非法", { ...VALID_INVITE_BODY, role: "author" }],
    ["expires_in_hours 越界", { ...VALID_INVITE_BODY, expires_in_hours: 0 }],
    ["identity_type 缺失", { ...VALID_INVITE_BODY, identity_type: undefined }],
    ["identity_type 非 email", { ...VALID_INVITE_BODY, identity_type: "phone" }],
    ["normalized_value 含控制字符", { ...VALID_INVITE_BODY, normalized_value: "a\u0000b" }],
    ["多余字段", { ...VALID_INVITE_BODY, project_id: "other-project" }],
  ])("创建邀请非法 body（%s）返 400 invalid_request", async (_label, body) => {
    const request = writeRequest({
      method: "POST",
      path: "/api/projects/demo/invitations",
      requestId: "rid-invite-invalid",
      cookie: session.cookie,
      csrfToken: session.csrfToken,
      body,
    });
    const response = await createInvitationRoute(request, {
      params: Promise.resolve({ slug: "demo" }),
    });
    await expectError(response, 400, ERROR_CODES.invalid_request, "rid-invite-invalid");
  });

  it("创建邀请：非法 slug 路径返 400 invalid_request", async () => {
    const request = writeRequest({
      method: "POST",
      path: "/api/projects/bad%20slug/invitations",
      requestId: "rid-invite-slug",
      cookie: session.cookie,
      csrfToken: session.csrfToken,
      body: VALID_INVITE_BODY,
    });
    const response = await createInvitationRoute(request, {
      params: Promise.resolve({ slug: "bad slug" }),
    });
    await expectError(response, 400, ERROR_CODES.invalid_request, "rid-invite-slug");
  });

  it("撤销邀请：非法 invitationId 路径返 400 invalid_request", async () => {
    const request = writeRequest({
      method: "DELETE",
      path: "/api/projects/demo/invitations/bad",
      requestId: "rid-revoke-id",
      cookie: session.cookie,
      csrfToken: session.csrfToken,
    });
    const response = await revokeInvitationRoute(request, {
      params: Promise.resolve({ slug: "demo", invitationId: "x".repeat(129) }),
    });
    await expectError(response, 400, ERROR_CODES.invalid_request, "rid-revoke-id");
  });

  it("移出成员：非法 userId 路径与非法 body 均返 400 invalid_request", async () => {
    const badPathRequest = writeRequest({
      method: "DELETE",
      path: "/api/projects/demo/members/bad",
      requestId: "rid-member-path",
      cookie: session.cookie,
      csrfToken: session.csrfToken,
    });
    const badPath = await removeMemberRoute(badPathRequest, {
      params: Promise.resolve({ slug: "demo", userId: "u".repeat(129) }),
    });
    await expectError(badPath, 400, ERROR_CODES.invalid_request, "rid-member-path");

    const mismatchRequest = writeRequest({
      method: "DELETE",
      path: "/api/projects/demo/members/user-1",
      requestId: "rid-member-mismatch",
      cookie: session.cookie,
      csrfToken: session.csrfToken,
      body: { user_id: "user-2" },
    });
    const mismatch = await removeMemberRoute(mismatchRequest, {
      params: Promise.resolve({ slug: "demo", userId: "user-1" }),
    });
    await expectError(mismatch, 400, ERROR_CODES.invalid_request, "rid-member-mismatch");

    const extraFieldRequest = writeRequest({
      method: "DELETE",
      path: "/api/projects/demo/members/user-1",
      requestId: "rid-member-extra",
      cookie: session.cookie,
      csrfToken: session.csrfToken,
      body: { user_id: "user-1", reason: "spoof" },
    });
    const extraField = await removeMemberRoute(extraFieldRequest, {
      params: Promise.resolve({ slug: "demo", userId: "user-1" }),
    });
    await expectError(extraField, 400, ERROR_CODES.invalid_request, "rid-member-extra");
  });

  it.each([
    ["缺少 target_user_id", {}],
    ["target_user_id 为空串", { target_user_id: "" }],
    ["target_user_id 含控制字符", { target_user_id: "u\u0000" }],
    ["多余字段", { target_user_id: "user-1", role: OWNER }],
  ])("交接非法 body（%s）返 400 invalid_request", async (_label, body) => {
    const request = writeRequest({
      method: "POST",
      path: "/api/projects/demo/ownership-transfer",
      requestId: "rid-transfer-body",
      cookie: session.cookie,
      csrfToken: session.csrfToken,
      body,
    });
    const response = await transferOwnershipRoute(request, {
      params: Promise.resolve({ slug: "demo" }),
    });
    await expectError(response, 400, ERROR_CODES.invalid_request, "rid-transfer-body");
  });

  it("邀请兑换：超长 token 路径返 410 invite_invalid", async () => {
    const request = writeRequest({
      method: "POST",
      path: "/api/invitations/bad/accept",
      requestId: "rid-accept-token",
      cookie: session.cookie,
      csrfToken: session.csrfToken,
    });
    const response = await acceptInvitationRoute(request, {
      params: Promise.resolve({ token: "t".repeat(513) }),
    });
    await expectError(response, 410, ERROR_CODES.invite_invalid, "rid-accept-token");
  });
});
