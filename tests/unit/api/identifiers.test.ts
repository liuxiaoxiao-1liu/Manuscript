import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  clientRequestIdSchema,
  formatIssuePath,
  opaqueIdSchema,
  opaqueTokenSchema,
  toValidationIssues,
} from "@server/api";
import type { ValidationIssue } from "@server/api";

/** 直接调用 schema 的 safeParse，不经过被测的解析封装。 */
function issuesOf(schema: z.ZodType, value: unknown): ValidationIssue[] {
  const result = schema.safeParse(value);
  if (result.success) {
    throw new Error("期望校验失败，实际通过");
  }
  return toValidationIssues(result.error);
}

describe("不透明 ID", () => {
  it("1 与 128 字符接受", () => {
    expect(opaqueIdSchema.safeParse("a").success).toBe(true);
    expect(opaqueIdSchema.safeParse("a".repeat(128)).success).toBe(true);
    expect(opaqueIdSchema.safeParse("mr_01HZX-9").success).toBe(true);
  });

  it("空串拒绝", () => {
    expect(issuesOf(opaqueIdSchema, "").map((issue) => issue.path)).toEqual([""]);
  });

  it("超过 128 字符拒绝", () => {
    expect(issuesOf(opaqueIdSchema, "a".repeat(129)).map((issue) => issue.path)).toEqual([""]);
  });

  it("非字符串拒绝", () => {
    expect(issuesOf(opaqueIdSchema, 42).map((issue) => issue.path)).toEqual([""]);
    expect(issuesOf(opaqueIdSchema, null).map((issue) => issue.path)).toEqual([""]);
    expect(issuesOf(opaqueIdSchema, ["a"]).map((issue) => issue.path)).toEqual([""]);
  });

  it("控制字符拒绝", () => {
    for (const value of ["\u0000", "a\nb", "a\rb", "a\tb", "a\u007fb", "\u001f"]) {
      const issues = issuesOf(opaqueIdSchema, value);
      expect(issues.map((issue) => issue.path)).toEqual([""]);
      expect(issues.map((issue) => issue.message)).toContain("标识不得包含控制字符");
    }
  });
});

describe("不透明令牌与幂等键", () => {
  it("令牌 512 字符接受、513 拒绝", () => {
    expect(opaqueTokenSchema.safeParse("t".repeat(512)).success).toBe(true);
    expect(issuesOf(opaqueTokenSchema, "t".repeat(513)).map((issue) => issue.path)).toEqual([""]);
    expect(issuesOf(opaqueTokenSchema, "").map((issue) => issue.path)).toEqual([""]);
  });

  it("幂等键与 ID 同界，且禁止控制字符", () => {
    expect(clientRequestIdSchema.safeParse("req-123").success).toBe(true);
    expect(issuesOf(clientRequestIdSchema, "r".repeat(129)).map((issue) => issue.path)).toEqual([
      "",
    ]);
    expect(issuesOf(clientRequestIdSchema, "req\n123").map((issue) => issue.path)).toEqual([""]);
  });
});

describe("issue 形状", () => {
  it("只含 path 与 message，路径为点号连接", () => {
    expect(formatIssuePath(["items", 0, "branch_id"])).toBe("items[0].branch_id");
    expect(formatIssuePath([])).toBe("");
    expect(formatIssuePath([2])).toBe("[2]");

    const [issue] = issuesOf(opaqueIdSchema, "");
    expect(issue).toBeDefined();
    expect(Object.keys(issue ?? {})).toEqual(["path", "message"]);
    expect(typeof issue?.message).toBe("string");
  });
});
