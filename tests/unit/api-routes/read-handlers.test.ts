import { describe, expect, it } from "vitest";

import { GET as getMyProjects } from "../../../app/api/my-projects/route";
import { GET as getNotifications } from "../../../app/api/notifications/route";
import { GET as getProject } from "../../../app/api/projects/[slug]/route";
import { GET as getMrDetail } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/route";
import { GET as getPublicProject } from "../../../app/api/public/projects/[slug]/route";
import { ERROR_CODES } from "@server/http";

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
  expect(Object.keys(body)).toEqual(["error"]);
  expect(Object.keys(body.error)).toEqual(["code", "message", "requestId"]);
  expect(body.error["code"]).toBe(code);
  expect(body.error["requestId"]).toBe(requestId);
}

describe("只读路由：非法路径参数与非法查询参数", () => {
  it("非法 slug 直接返 400 invalid_request，不触达服务层", async () => {
    const response = await getProject(requestWith("/api/projects/bad%20slug", "rid-bad-slug"), {
      params: Promise.resolve({ slug: "bad slug" }),
    });
    await expectErrorResponse(response, 400, ERROR_CODES.invalid_request, "rid-bad-slug");
  });

  it("非法 MR ID 直接返 400 invalid_request", async () => {
    const response = await getMrDetail(
      requestWith("/api/projects/demo/merge-requests/bad", "rid-bad-mr"),
      { params: Promise.resolve({ slug: "demo", mrId: "x".repeat(129) }) },
    );
    await expectErrorResponse(response, 400, ERROR_CODES.invalid_request, "rid-bad-mr");
  });

  it("公开页非法 slug 同样归 invalid_request", async () => {
    const response = await getPublicProject(
      requestWith("/api/public/projects/-bad", "rid-bad-public"),
      { params: Promise.resolve({ slug: "-bad" }) },
    );
    await expectErrorResponse(response, 400, ERROR_CODES.invalid_request, "rid-bad-public");
  });
});

describe("只读路由：未登录分支（01 §8、02 §11）", () => {
  it("/api/my-projects 未登录返 401 unauthenticated", async () => {
    const response = await getMyProjects(requestWith("/api/my-projects", "rid-my-anon"));
    await expectErrorResponse(response, 401, ERROR_CODES.unauthenticated, "rid-my-anon");
  });

  it("/api/notifications 未登录返 401 unauthenticated", async () => {
    const response = await getNotifications(requestWith("/api/notifications", "rid-notify-anon"));
    await expectErrorResponse(response, 401, ERROR_CODES.unauthenticated, "rid-notify-anon");
  });
});
