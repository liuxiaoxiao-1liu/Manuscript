import { describe, expect, it } from "vitest";

import {
  searchItemHref,
  searchItemKey,
  searchItemSourceLabel,
} from "../../../../app/features/search/item-link";
import {
  buildSearchPath,
  createSearchRequestSequence,
  SEARCH_QUERY_LENGTH_MESSAGE,
  validateSearchQueryInput,
} from "../../../../app/features/search/query";
import type { ProjectSearchItem } from "../../../../app/shared/api/types";

describe("搜索关键词校验（q 1–100）", () => {
  it("去首尾空白后 1–100 个字符有效", () => {
    expect(validateSearchQueryInput("  hello  ")).toEqual({ ok: true, value: "hello" });
    expect(validateSearchQueryInput("a")).toEqual({ ok: true, value: "a" });
    expect(validateSearchQueryInput("a".repeat(100))).toEqual({
      ok: true,
      value: "a".repeat(100),
    });
  });

  it("空串、全空白与超长返回统一提示", () => {
    expect(validateSearchQueryInput("")).toEqual({
      ok: false,
      message: SEARCH_QUERY_LENGTH_MESSAGE,
    });
    expect(validateSearchQueryInput("   ")).toEqual({
      ok: false,
      message: SEARCH_QUERY_LENGTH_MESSAGE,
    });
    expect(validateSearchQueryInput("a".repeat(101))).toEqual({
      ok: false,
      message: SEARCH_QUERY_LENGTH_MESSAGE,
    });
    expect(SEARCH_QUERY_LENGTH_MESSAGE).toBe("搜索关键词需为 1–100 个字符");
  });
});

describe("搜索查询参数构造", () => {
  it("只带 q 时返回编码后的搜索路径", () => {
    expect(buildSearchPath("demo", { q: "a b" })).toBe("/api/projects/demo/search?q=a%20b");
    expect(buildSearchPath("a b", { q: " 写作 " })).toBe(
      "/api/projects/a%20b/search?q=%E5%86%99%E4%BD%9C",
    );
  });

  it("透传 cursor / snapshot_token / page_size，slug 编码", () => {
    expect(
      buildSearchPath("a b", {
        q: "a b",
        cursor: "c=1",
        snapshotToken: "s/1",
        pageSize: 20,
      }),
    ).toBe("/api/projects/a%20b/search?q=a%20b&cursor=c%3D1&snapshot_token=s%2F1&page_size=20");
  });

  it("游标为空值时不附加该参数", () => {
    expect(buildSearchPath("demo", { q: "x", cursor: null, snapshotToken: null })).toBe(
      "/api/projects/demo/search?q=x",
    );
  });
});

describe("搜索请求竞态保护", () => {
  it("连续提交只采纳最后一次请求，过期响应被识别为非最新", () => {
    const sequence = createSearchRequestSequence();
    const first = sequence.next();
    expect(sequence.isLatest(first)).toBe(true);

    const second = sequence.next();
    expect(sequence.isLatest(first)).toBe(false);
    expect(sequence.isLatest(second)).toBe(true);
  });

  it("校验失败等场景调用 next 可作废在途请求", () => {
    const sequence = createSearchRequestSequence();
    const inFlight = sequence.next();
    sequence.next();
    expect(sequence.isLatest(inFlight)).toBe(false);
  });
});

describe("搜索结果条目的来源文案、落地链接与 key", () => {
  const mainItem: ProjectSearchItem = {
    kind: "paragraph",
    source: "main",
    paragraph_id: "p-1",
    snippet: "主干片段",
  };
  const branchItem: ProjectSearchItem = {
    kind: "paragraph",
    source: "branch",
    branch_id: "b/1",
    paragraph_id: "p-2",
    snippet: "分支片段",
  };
  const commentItem: ProjectSearchItem = {
    kind: "comment",
    mr_id: "mr/1",
    comment_id: "c-1",
    snippet: "评论片段",
  };

  it("三类条目来源文案分别为主干段落 / 分支段落 / 评论", () => {
    expect(searchItemSourceLabel(mainItem)).toBe("主干段落");
    expect(searchItemSourceLabel(branchItem)).toBe("分支段落");
    expect(searchItemSourceLabel(commentItem)).toBe("评论");
  });

  it("链接分别落公开页 / 分支页 / MR 详情页，并携带定位锚点", () => {
    expect(searchItemHref("a b", mainItem)).toBe("/p/a%20b#paragraph-p-1");
    expect(searchItemHref("a b", branchItem)).toBe("/projects/a%20b/branches/b%2F1#paragraph-p-2");
    expect(searchItemHref("a b", commentItem)).toBe("/projects/a%20b/mrs/mr%2F1#comment-c-1");
  });

  it("React key 由来源与资源 ID 组成", () => {
    expect(searchItemKey(mainItem)).toBe("main:p-1");
    expect(searchItemKey(branchItem)).toBe("branch:b/1:p-2");
    expect(searchItemKey(commentItem)).toBe("comment:mr/1:c-1");
  });
});
