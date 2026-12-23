/**
 * 冲突面板读路由的入口边界单测（01 §8、02 §10、07 §6）。
 *
 * 覆盖路径形状与查询参数（400 invalid_request）以及未登录按项目内只读资源返 404；
 * 可见性分流、键集与归档由集成测试覆盖（tests/integration/read-routes/conflicts.test.ts）。
 */
import { describe, expect, it } from "vitest";

import { ERROR_CODES } from "@server/http";

import { GET as getConflictPanel } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/conflicts/route";

const PATH = "/api/projects/demo/merge-requests/mr-1/conflicts";

function requestWith(url: string, requestId: string): Request {
  return new Request(`http://localhost${url}`, {
    method: "GET",
    headers: { "X-Request-Id": requestId },
  });
}

async function expectErrorResponse(
  response: Response,
  status: number,
  code: string,
  requestId: string,
): Promise<void> {
  const body = (await response.json()) as { error: Record<string, unknown> };
  expect(response.status).toBe(status);
  expect(response.headers.get("X-Request-Id")).toBe(requestId);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(Object.keys(body)).toEqual(["error"]);
  expect(Object.keys(body.error)).toEqual(["code", "message", "requestId"]);
  expect(body.error["code"]).toBe(code);
  expect(body.error["requestId"]).toBe(requestId);
}

function callRoute(
  request: Request,
  params: { readonly slug: string; readonly mrId: string },
): Promise<Response> {
  return getConflictPanel(request, { params: Promise.resolve(params) });
}

describe("冲突面板路由：路径参数形状校验", () => {
  it.each(["bad slug", "-bad", ""])("非法 slug %j 返回 400 invalid_request", async (slug) => {
    const rid = "rid-conflict-bad-slug";
    const response = await callRoute(
      requestWith(`/api/projects/${encodeURIComponent(slug)}/merge-requests/mr-1/conflicts`, rid),
      { slug, mrId: "mr-1" },
    );
    await expectErrorResponse(response, 400, ERROR_CODES.invalid_request, rid);
  });

  it.each(["", "x".repeat(129), "bad\u0000id"])(
    "非法 mrId %j 返回 400 invalid_request",
    async (mrId) => {
      const rid = "rid-conflict-bad-mr";
      const response = await callRoute(
        requestWith(`/api/projects/demo/merge-requests/${encodeURIComponent(mrId)}/conflicts`, rid),
        { slug: "demo", mrId },
      );
      await expectErrorResponse(response, 400, ERROR_CODES.invalid_request, rid);
    },
  );
});

describe("冲突面板路由：查询参数禁令", () => {
  it.each(["?scope=full", "?cursor=abc", "?a=1&a=2"])(
    "未知或重复查询参数 %s 返回 400 invalid_request",
    async (query) => {
      const rid = "rid-conflict-query";
      const response = await callRoute(requestWith(`${PATH}${query}`, rid), {
        slug: "demo",
        mrId: "mr-1",
      });
      await expectErrorResponse(response, 400, ERROR_CODES.invalid_request, rid);
    },
  );

  it("参数形状错误先于查询参数判定：非法 slug 带查询仍为 400", async () => {
    const rid = "rid-conflict-order";
    const response = await callRoute(
      requestWith("/api/projects/bad%20slug/merge-requests/mr-1/conflicts?scope=full", rid),
      { slug: "bad slug", mrId: "mr-1" },
    );
    await expectErrorResponse(response, 400, ERROR_CODES.invalid_request, rid);
  });
});

describe("冲突面板路由：未登录按项目内只读资源返回 404", () => {
  it("无会话访问合法路径返回 404 not_found，不用 401 暗示资源存在", async () => {
    const rid = "rid-conflict-anonymous";
    const response = await callRoute(requestWith(PATH, rid), { slug: "demo", mrId: "mr-1" });
    await expectErrorResponse(response, 404, ERROR_CODES.not_found, rid);
  });

  it("未登录访问不存在项目同样 404，响应形状一致", async () => {
    const rid = "rid-conflict-anonymous-missing";
    const response = await callRoute(
      requestWith("/api/projects/missing/merge-requests/mr-1/conflicts", rid),
      { slug: "missing", mrId: "mr-1" },
    );
    await expectErrorResponse(response, 404, ERROR_CODES.not_found, rid);
  });
});
