import { describe, expect, it } from "vitest";
import { DEFAULT_PAGE_SIZE, MAX_BODY_BYTES, parseListQuery } from "@server/api";
import { expectIssuePaths, expectOk, expectSingleIssue } from "./support/assertions";

describe("分页查询入参", () => {
  it("空查询使用默认页大小 20", () => {
    expect(DEFAULT_PAGE_SIZE).toBe(20);
    const data = expectOk(parseListQuery({}));
    expect(data.page_size).toBe(20);
    expect(data.cursor).toBeUndefined();
    expect(data.snapshot_token).toBeUndefined();
  });

  it("游标与快照令牌原样透传", () => {
    const data = expectOk(
      parseListQuery({ cursor: "abc.def", snapshot_token: "snap-1", page_size: 30 }),
    );
    expect(data).toEqual({ cursor: "abc.def", snapshot_token: "snap-1", page_size: 30 });
  });

  it("页大小上下界", () => {
    expect(expectOk(parseListQuery({ page_size: 1 })).page_size).toBe(1);
    expect(expectOk(parseListQuery({ page_size: 100 })).page_size).toBe(100);
    expect(expectOk(parseListQuery({ page_size: "100" })).page_size).toBe(100);
    expect(expectOk(parseListQuery({ page_size: " 30 " })).page_size).toBe(30);
  });

  it("页大小 0 与 101 拒绝", () => {
    expectIssuePaths(parseListQuery({ page_size: 0 }), ["page_size"]);
    expectIssuePaths(parseListQuery({ page_size: 101 }), ["page_size"]);
    expectIssuePaths(parseListQuery({ page_size: "0" }), ["page_size"]);
    expectIssuePaths(parseListQuery({ page_size: "101" }), ["page_size"]);
  });

  it("页大小非整数、NaN、Infinity 拒绝", () => {
    expectIssuePaths(parseListQuery({ page_size: 1.5 }), ["page_size"]);
    expectIssuePaths(parseListQuery({ page_size: Number.NaN }), ["page_size"]);
    expectIssuePaths(parseListQuery({ page_size: Number.POSITIVE_INFINITY }), ["page_size"]);
    expectIssuePaths(parseListQuery({ page_size: Number.NEGATIVE_INFINITY }), ["page_size"]);
  });

  it("非规范数字串拒绝，不依赖 Number() 的宽松语义", () => {
    expectIssuePaths(parseListQuery({ page_size: "1.5" }), ["page_size"]);
    expectIssuePaths(parseListQuery({ page_size: "1e2" }), ["page_size"]);
    expectIssuePaths(parseListQuery({ page_size: "+30" }), ["page_size"]);
    expectIssuePaths(parseListQuery({ page_size: "-5" }), ["page_size"]);
    expectIssuePaths(parseListQuery({ page_size: "abc" }), ["page_size"]);
    expectIssuePaths(parseListQuery({ page_size: true }), ["page_size"]);
  });

  it("空串页大小回落默认值", () => {
    expect(expectOk(parseListQuery({ page_size: "" })).page_size).toBe(20);
    expect(expectOk(parseListQuery({ page_size: "   " })).page_size).toBe(20);
  });

  it("未知查询参数拒绝", () => {
    const issue = expectSingleIssue(parseListQuery({ pageSize: 20 }), "");
    expect(issue.message).toContain("pageSize");
  });

  it("游标空串、超长与控制字符拒绝", () => {
    expectIssuePaths(parseListQuery({ cursor: "" }), ["cursor"]);
    expectIssuePaths(parseListQuery({ cursor: "a".repeat(513) }), ["cursor"]);
    expectIssuePaths(parseListQuery({ cursor: "abc\u0000def" }), ["cursor"]);
    expectIssuePaths(parseListQuery({ snapshot_token: "" }), ["snapshot_token"]);
    expectIssuePaths(parseListQuery({ snapshot_token: "s\nap" }), ["snapshot_token"]);
  });

  it("body 大小上限是唯一常量 64KiB", () => {
    expect(MAX_BODY_BYTES).toBe(64 * 1024);
  });
});
