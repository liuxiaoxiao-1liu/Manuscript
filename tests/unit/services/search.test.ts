import { describe, expect, it } from "vitest";

import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { escapeLikePattern, normalizeSearchQuery } from "@server/services";

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof HttpBoundaryError) {
      return error.code;
    }
    throw error;
  }
  throw new Error("期望抛出 HttpBoundaryError，但调用没有报错");
}

describe("项目内搜索查询归一（01 §8、02 §10）", () => {
  it("q 去首尾空白后 1–100 字符", () => {
    expect(normalizeSearchQuery("alpha")).toBe("alpha");
    expect(normalizeSearchQuery("  alpha  ")).toBe("alpha");
    expect(normalizeSearchQuery("a".repeat(100))).toBe("a".repeat(100));
  });

  it("q 缺失、空白、超过 100 字符返 invalid_request", () => {
    expect(codeOf(() => normalizeSearchQuery(null))).toBe(ERROR_CODES.invalid_request);
    expect(codeOf(() => normalizeSearchQuery(undefined))).toBe(ERROR_CODES.invalid_request);
    expect(codeOf(() => normalizeSearchQuery(""))).toBe(ERROR_CODES.invalid_request);
    expect(codeOf(() => normalizeSearchQuery("   "))).toBe(ERROR_CODES.invalid_request);
    expect(codeOf(() => normalizeSearchQuery("a".repeat(101)))).toBe(ERROR_CODES.invalid_request);
  });

  it("LIKE 通配符 % _ \\ 转义为字面量", () => {
    expect(escapeLikePattern("plain")).toBe("plain");
    expect(escapeLikePattern("100%")).toBe("100\\%");
    expect(escapeLikePattern("a_b")).toBe("a\\_b");
    expect(escapeLikePattern("c\\d")).toBe("c\\\\d");
    expect(escapeLikePattern("a%_\\b")).toBe("a\\%\\_\\\\b");
  });
});
