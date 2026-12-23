import { describe, expect, it } from "vitest";

import { THREAD_STATUS } from "@contracts/enums";
import {
  COMMENTS_SCOPE,
  MAX_COMMENT_BODY_LENGTH,
  parseCommentsListQuery,
  parseCreateCommentBody,
  parseThreadStatusBody,
} from "@server/api";

import { expectIssuePaths, expectOk, expectSingleIssue } from "./support/assertions";

const [OPEN, RESOLVED] = THREAD_STATUS;

describe("评论创建载荷（02 §2、02 §11）", () => {
  it("接受行内评论、MR 级评论与显式 null", () => {
    expect(expectOk(parseCreateCommentBody({ body: "逐段意见", paragraph_id: "p-1" }))).toEqual({
      body: "逐段意见",
      paragraph_id: "p-1",
    });
    expect(expectOk(parseCreateCommentBody({ body: "整体意见" }))).toEqual({ body: "整体意见" });
    expect(
      expectOk(parseCreateCommentBody({ body: "整体意见", paragraph_id: null, thread_id: null })),
    ).toEqual({ body: "整体意见", paragraph_id: null, thread_id: null });
  });

  it("接受带 thread_id 的行内回复", () => {
    expect(
      expectOk(parseCreateCommentBody({ body: "回复", paragraph_id: "p-1", thread_id: "t-1" })),
    ).toEqual({ body: "回复", paragraph_id: "p-1", thread_id: "t-1" });
  });

  it("空正文、仅空白、超过 4000 字符都拒绝，4000 字符通过", () => {
    expectIssuePaths(parseCreateCommentBody({ body: "" }), ["body"]);
    expectIssuePaths(parseCreateCommentBody({ body: "  \n\t" }), ["body"]);
    expectIssuePaths(parseCreateCommentBody({ body: "a".repeat(MAX_COMMENT_BODY_LENGTH + 1) }), [
      "body",
    ]);
    const longest = expectOk(parseCreateCommentBody({ body: "a".repeat(MAX_COMMENT_BODY_LENGTH) }));
    expect(longest.body).toHaveLength(MAX_COMMENT_BODY_LENGTH);
  });

  it("缺 body 拒绝；未知字段按根级错误拒绝（含试图自带 round_number）", () => {
    expectIssuePaths(parseCreateCommentBody({ paragraph_id: "p-1" }), ["body"]);
    const issue = expectSingleIssue(parseCreateCommentBody({ body: "ok", round_number: 2 }), "");
    expect(issue.message).toContain("round_number");
    expectIssuePaths(parseCreateCommentBody({ body: "ok", author_id: "u-1" }), [""]);
  });

  it("paragraph_id / thread_id 形状非法拒绝", () => {
    expectIssuePaths(parseCreateCommentBody({ body: "ok", paragraph_id: "" }), ["paragraph_id"]);
    expectIssuePaths(parseCreateCommentBody({ body: "ok", paragraph_id: 7 }), ["paragraph_id"]);
    expectIssuePaths(parseCreateCommentBody({ body: "ok", thread_id: 7 }), ["thread_id"]);
    expectIssuePaths(parseCreateCommentBody({ body: "ok", thread_id: "t".repeat(129) }), [
      "thread_id",
    ]);
    expectIssuePaths(parseCreateCommentBody({ body: "ok", thread_id: "t\u0000_1" }), ["thread_id"]);
  });

  it("非对象载荷不抛异常，按根级错误返回", () => {
    for (const input of [null, undefined, "text", 42, [], true]) {
      const result = parseCreateCommentBody(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.map((issue) => issue.path)).toEqual([""]);
      }
    }
  });
});

describe("讨论串状态载荷（02 §2、04 §2.3）", () => {
  it("只接受 open 与 resolved", () => {
    expect(expectOk(parseThreadStatusBody({ status: OPEN }))).toEqual({ status: "open" });
    expect(expectOk(parseThreadStatusBody({ status: RESOLVED }))).toEqual({ status: "resolved" });
  });

  it("非法状态、缺失、类型错误与未知字段拒绝", () => {
    expectIssuePaths(parseThreadStatusBody({ status: "closed" }), ["status"]);
    expectIssuePaths(parseThreadStatusBody({ status: "" }), ["status"]);
    expectIssuePaths(parseThreadStatusBody({ status: 1 }), ["status"]);
    expectIssuePaths(parseThreadStatusBody({}), ["status"]);
    expectIssuePaths(parseThreadStatusBody({ status: OPEN, mr_id: "mr-1" }), [""]);
  });

  it("非对象载荷按根级错误返回", () => {
    for (const input of [null, undefined, "open", 7, []]) {
      const result = parseThreadStatusBody(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.map((issue) => issue.path)).toEqual([""]);
      }
    }
  });
});

describe("评论列表查询载荷（03 §8）", () => {
  it("scope 缺省、latest、all 通过，其他值拒绝", () => {
    const empty = expectOk(parseCommentsListQuery({}));
    expect(empty.scope).toBeUndefined();
    expect(expectOk(parseCommentsListQuery({ scope: COMMENTS_SCOPE[0] }))).toEqual({
      scope: "latest",
    });
    expect(expectOk(parseCommentsListQuery({ scope: "all", page_size: "20" }))).toEqual({
      scope: "all",
      page_size: "20",
    });
    expectIssuePaths(parseCommentsListQuery({ scope: "history" }), ["scope"]);
    expectIssuePaths(parseCommentsListQuery({ unknown: "1" }), [""]);
  });
});
