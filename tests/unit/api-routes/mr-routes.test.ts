import { afterEach, beforeEach, describe, it } from "vitest";

import { ERROR_CODES } from "@server/http";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { POST as approveMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/approve/route";

import {
  expectError,
  installFakeSession,
  mrEndpointCalls,
  writeRequest,
  type SessionFixture,
} from "./mr-routes-harness";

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
