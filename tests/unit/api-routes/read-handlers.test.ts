import { describe, expect, it } from "vitest";

import { pageMyProjects } from "../../../app/api/my-projects/_lib/my-projects-page";
import { GET as getMyProjects } from "../../../app/api/my-projects/route";
import { GET as getNotifications } from "../../../app/api/notifications/route";
import { GET as getProject } from "../../../app/api/projects/[slug]/route";
import { GET as getMrDetail } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/route";
import { GET as getPublicProject } from "../../../app/api/public/projects/[slug]/route";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import type { MyProjectEntryView } from "@server/services";

const SECRET = "unit-test-my-projects-secret-at-least-32";
const NOW = new Date("2026-12-15T00:00:00.000Z");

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

function projectEntry(index: number): MyProjectEntryView {
  return {
    project_id: `project-${index}`,
    slug: `slug-${index}`,
    name: `项目 ${index}`,
    roles: ["AUTHOR"],
    archived: false,
    read_only: false,
  };
}

function rejectionCode(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof HttpBoundaryError) {
      return error.code;
    }
    throw error;
  }
  throw new Error("期望抛出 HttpBoundaryError，但调用成功返回");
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

describe("我的项目路由层分页（01 §7、02 §10、03 §5）", () => {
  const result = { items: [projectEntry(1), projectEntry(2), projectEntry(3)], total: 3 };
  const deps = { secret: SECRET, now: NOW };

  it("逐页并集等于完整可见集合，total 与 snapshot_token 保持一致", () => {
    const first = pageMyProjects(result, "user-1", { page_size: "2" }, deps);
    expect(first.items.map((item) => item.project_id)).toEqual(["project-1", "project-2"]);
    expect(first.total).toBe(3);
    expect(first.next_cursor).not.toBeNull();

    const second = pageMyProjects(
      result,
      "user-1",
      {
        cursor: first.next_cursor as string,
        snapshot_token: first.snapshot_token,
        page_size: "2",
      },
      deps,
    );
    expect(second.items.map((item) => item.project_id)).toEqual(["project-3"]);
    expect(second.total).toBe(3);
    expect(second.next_cursor).toBeNull();
    expect(second.snapshot_token).toBe(first.snapshot_token);
  });

  it("游标缺 snapshot_token、跨用户复用、篡改与页大小越界分别返对应业务码", () => {
    const first = pageMyProjects(result, "user-1", { page_size: "1" }, deps);
    const cursor = first.next_cursor as string;

    expect(
      rejectionCode(() => pageMyProjects(result, "user-1", { cursor, page_size: "1" }, deps)),
    ).toBe(ERROR_CODES.invalid_cursor);
    expect(
      rejectionCode(() =>
        pageMyProjects(
          result,
          "user-2",
          { cursor, snapshot_token: first.snapshot_token, page_size: "1" },
          deps,
        ),
      ),
    ).toBe(ERROR_CODES.invalid_cursor);
    expect(
      rejectionCode(() =>
        pageMyProjects(
          result,
          "user-1",
          { cursor: `${cursor.slice(0, -1)}A`, snapshot_token: first.snapshot_token },
          deps,
        ),
      ),
    ).toBe(ERROR_CODES.invalid_cursor);
    expect(rejectionCode(() => pageMyProjects(result, "user-1", { page_size: "101" }, deps))).toBe(
      ERROR_CODES.page_size_exceeded,
    );
    expect(rejectionCode(() => pageMyProjects(result, "user-1", { page_size: "0" }, deps))).toBe(
      ERROR_CODES.invalid_request,
    );
    expect(rejectionCode(() => pageMyProjects(result, "user-1", { page_size: "abc" }, deps))).toBe(
      ERROR_CODES.invalid_request,
    );
  });
});
