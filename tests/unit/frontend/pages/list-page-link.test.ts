import { describe, expect, it } from "vitest";
import { nextPageHref, pageHref, readQueryValue } from "../../../../app/features/lists/page-link";

describe("列表分页链接", () => {
  it("首屏不带任何参数", () => {
    expect(pageHref("/my-projects", {})).toBe("/my-projects");
    expect(pageHref("/my-projects", { cursor: null, snapshot_token: null })).toBe("/my-projects");
  });

  it("翻页必须携带快照令牌，且游标原样透传", () => {
    const href = nextPageHref("/my-projects", {
      next_cursor: "cursor-2",
      snapshot_token: "snapshot-1",
    });
    expect(href).toBe("/my-projects?cursor=cursor-2&snapshot_token=snapshot-1");
  });

  it("游标中的特殊字符按查询参数编码，不做解析", () => {
    const href = nextPageHref("/notifications", {
      next_cursor: "a b&c=d",
      snapshot_token: "s/1",
    });
    expect(href).toBe("/notifications?cursor=a+b%26c%3Dd&snapshot_token=s%2F1");
  });

  it("没有下一页时不生成链接", () => {
    expect(nextPageHref("/my-projects", { next_cursor: null, snapshot_token: "s" })).toBeNull();
    expect(nextPageHref("/my-projects", { next_cursor: "", snapshot_token: "s" })).toBeNull();
  });

  it("查询参数取值只接受字符串，空值与数组首项为空时返回 null", () => {
    expect(readQueryValue(undefined)).toBeNull();
    expect(readQueryValue("")).toBeNull();
    expect(readQueryValue(["cursor-1", "cursor-2"])).toBe("cursor-1");
    expect(readQueryValue(["", "cursor-2"])).toBeNull();
    expect(readQueryValue("cursor-1")).toBe("cursor-1");
  });
});
