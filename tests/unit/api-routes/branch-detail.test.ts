/**
 * 分支详情路由的参数形状校验（01 §8、07 §6：非法入参归 invalid_request）。
 *
 * 只验证边界拦截；可见性与归档分支由集成测试覆盖（tests/integration/read-routes/branches.test.ts）。
 */
import { describe, expect, it } from "vitest";

import { GET as getBranchDetail } from "../../../app/api/projects/[slug]/branches/[branchId]/route";
import { parseBranchIdParam } from "../../../app/api/projects/[slug]/branches/_lib/branch-params";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";

function requestWith(url: string, requestId: string): Request {
  return new Request(`http://localhost${url}`, {
    method: "GET",
    headers: { "X-Request-Id": requestId },
  });
}

async function expectInvalidRequest(response: Response, requestId: string): Promise<void> {
  const body = (await response.json()) as { error: Record<string, unknown> };
  expect(response.status).toBe(400);
  expect(response.headers.get("X-Request-Id")).toBe(requestId);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(Object.keys(body)).toEqual(["error"]);
  expect(Object.keys(body.error)).toEqual(["code", "message", "requestId"]);
  expect(body.error["code"]).toBe(ERROR_CODES.invalid_request);
  expect(body.error["requestId"]).toBe(requestId);
}

function codeOf(run: () => unknown): string {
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

describe("分支详情路由：路径参数形状校验", () => {
  it("合法分支 ID 通过，空串、超长与控制字符归 invalid_request", () => {
    expect(parseBranchIdParam("branch_01HZX-9")).toBe("branch_01HZX-9");
    for (const branchId of ["", "x".repeat(129), "bad\nid", "bad\u0000id"]) {
      expect(codeOf(() => parseBranchIdParam(branchId))).toBe(ERROR_CODES.invalid_request);
    }
  });

  it("非法 slug 直接返 400 invalid_request，不触达服务层", async () => {
    const rid = "rid-branch-bad-slug";
    const response = await getBranchDetail(
      requestWith("/api/projects/bad%20slug/branches/b1", rid),
      {
        params: Promise.resolve({ slug: "bad slug", branchId: "b1" }),
      },
    );
    await expectInvalidRequest(response, rid);
  });

  it("非法 branchId 直接返 400 invalid_request", async () => {
    for (const [index, branchId] of ["", "x".repeat(129), "bad\u0000id"].entries()) {
      const rid = `rid-branch-bad-id-${String(index)}`;
      const response = await getBranchDetail(
        requestWith(`/api/projects/demo/branches/${encodeURIComponent(branchId)}`, rid),
        { params: Promise.resolve({ slug: "demo", branchId }) },
      );
      await expectInvalidRequest(response, rid);
    }
  });
});

describe("分支详情路由：查询参数禁令", () => {
  it("任何查询参数都按未知字段返 400 invalid_request", async () => {
    const rid = "rid-branch-query";
    const response = await getBranchDetail(
      requestWith("/api/projects/demo/branches/b1?cursor=abc", rid),
      { params: Promise.resolve({ slug: "demo", branchId: "b1" }) },
    );
    await expectInvalidRequest(response, rid);
  });

  it("重复同名查询键同样返 400 invalid_request", async () => {
    const rid = "rid-branch-query-dup";
    const response = await getBranchDetail(
      requestWith("/api/projects/demo/branches/b1?page_size=1&page_size=2", rid),
      { params: Promise.resolve({ slug: "demo", branchId: "b1" }) },
    );
    await expectInvalidRequest(response, rid);
  });
});
