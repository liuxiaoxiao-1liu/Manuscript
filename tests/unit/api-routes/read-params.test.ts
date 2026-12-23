import { describe, expect, it } from "vitest";

import {
  assertNoQuery,
  parseListQuery,
  parseMrIdParam,
  parseSlugParam,
} from "../../../app/api/projects/_lib/read-params";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";

function getRequest(url: string): Request {
  return new Request(`http://localhost${url}`, { method: "GET" });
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

describe("只读路由查询参数解析（01 §8、02 §10）", () => {
  it("空查询串返回空对象，不补默认值（默认页大小由服务层决定）", () => {
    expect(parseListQuery(getRequest("/api/notifications"))).toEqual({});
  });

  it("cursor / snapshot_token / page_size 原样透传给服务层", () => {
    const query = parseListQuery(
      getRequest("/api/notifications?cursor=c1&snapshot_token=s1&page_size=100"),
    );
    expect(query).toEqual({ cursor: "c1", snapshot_token: "s1", page_size: "100" });
  });

  it("未知查询字段归 invalid_request", () => {
    expect(codeOf(() => parseListQuery(getRequest("/api/notifications?offset=10")))).toBe(
      ERROR_CODES.invalid_request,
    );
  });

  it("重复查询键归 invalid_request", () => {
    expect(
      codeOf(() => parseListQuery(getRequest("/api/notifications?page_size=1&page_size=2"))),
    ).toBe(ERROR_CODES.invalid_request);
  });

  it("非列表端点拒绝任何查询参数", () => {
    expect(codeOf(() => assertNoQuery(getRequest("/api/projects/demo?x=1")))).toBe(
      ERROR_CODES.invalid_request,
    );
    expect(() => assertNoQuery(getRequest("/api/projects/demo"))).not.toThrow();
  });
});

describe("只读路由路径参数形状校验（01 §7、01 §8）", () => {
  it("合法 slug 通过", () => {
    expect(parseSlugParam("it-svc-demo-01")).toBe("it-svc-demo-01");
    expect(parseSlugParam("a.b_c-1")).toBe("a.b_c-1");
  });

  it("空 slug、超长 slug、含空白/控制字符或起点非字母数字都归 invalid_request", () => {
    for (const slug of ["", "a".repeat(129), "bad slug", "-leading", "bad\u0000slug"]) {
      expect(codeOf(() => parseSlugParam(slug))).toBe(ERROR_CODES.invalid_request);
    }
  });

  it("MR ID 按不透明 ID 形状校验，非法归 invalid_request", () => {
    expect(parseMrIdParam("mr_01HZX-9")).toBe("mr_01HZX-9");
    for (const mrId of ["", "x".repeat(129), "bad\nid", "bad\u0000id"]) {
      expect(codeOf(() => parseMrIdParam(mrId))).toBe(ERROR_CODES.invalid_request);
    }
  });
});
