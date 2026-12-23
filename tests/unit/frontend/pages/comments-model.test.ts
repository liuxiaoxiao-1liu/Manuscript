import { describe, expect, it } from "vitest";

import {
  commentDraftError,
  commentsPath,
  commentsScopeQuery,
  createCommentBody,
  createCommentRequest,
  DEFAULT_COMMENTS_SCOPE,
  EMPTY_COMMENT_DRAFT,
  groupComments,
  nextThreadStatus,
  sortComments,
  threadActionLabel,
  threadStatusRequest,
} from "../../../../app/features/comments/model";
import type { CommentEntry } from "../../../../app/shared/api/types";

function makeComment(
  overrides: Partial<CommentEntry> & Pick<CommentEntry, "comment_id">,
): CommentEntry {
  return {
    author_id: "author-1",
    body: `body-${overrides.comment_id}`,
    paragraph_id: null,
    thread_id: null,
    thread_status: null,
    round_number: 1,
    created_at: "2026-01-01T00:00:00.000Z",
    voided: false,
    ...overrides,
  };
}

describe("评论列表查询参数与轮次开关（03-frontend §8）", () => {
  it("默认仅最新轮次，scope 参数取值 latest / all", () => {
    expect(DEFAULT_COMMENTS_SCOPE).toBe("latest");
    expect(commentsScopeQuery("latest")).toBe("scope=latest");
    expect(commentsScopeQuery("all")).toBe("scope=all");
  });

  it("评论列表路径带 scope，分页参数按共享规则透传且 slug / mrId 编码", () => {
    expect(commentsPath("demo", "mr-1")).toBe(
      "/api/projects/demo/merge-requests/mr-1/comments?scope=latest",
    );
    expect(
      commentsPath("a b", "m/1", "all", {
        cursor: "c==1",
        snapshotToken: "s/1",
        pageSize: 50,
      }),
    ).toBe(
      "/api/projects/a%20b/merge-requests/m%2F1/comments?scope=all&cursor=c%3D%3D1&snapshot_token=s%2F1&page_size=50",
    );
  });
});

describe("评论排序与讨论串分组", () => {
  it("按轮次升序 → 创建时间升序 → comment_id 升序排列", () => {
    const entries = [
      makeComment({ comment_id: "c-4", round_number: 2, created_at: "2026-01-01T00:02:00.000Z" }),
      makeComment({ comment_id: "c-2", round_number: 1, created_at: "2026-01-01T00:03:00.000Z" }),
      makeComment({ comment_id: "c-3", round_number: 1, created_at: "2026-01-01T00:01:00.000Z" }),
      makeComment({ comment_id: "c-1", round_number: 1, created_at: "2026-01-01T00:01:00.000Z" }),
    ];
    expect(sortComments(entries).map((entry) => entry.comment_id)).toEqual([
      "c-1",
      "c-3",
      "c-2",
      "c-4",
    ]);
    expect(entries.map((entry) => entry.comment_id)).toEqual(["c-4", "c-2", "c-3", "c-1"]);
  });

  it("按 thread_id 分组，未挂讨论串的评论进 general，讨论串按最早评论排序", () => {
    const grouped = groupComments([
      makeComment({
        comment_id: "c-t1-2",
        thread_id: "t-1",
        thread_status: "resolved",
        paragraph_id: "p-1",
        round_number: 2,
        created_at: "2026-01-01T00:02:00.000Z",
      }),
      makeComment({
        comment_id: "c-t2",
        thread_id: "t-2",
        thread_status: "open",
        paragraph_id: "p-2",
        round_number: 1,
        created_at: "2026-01-01T00:01:00.000Z",
      }),
      makeComment({
        comment_id: "c-t1-1",
        thread_id: "t-1",
        thread_status: "resolved",
        paragraph_id: "p-1",
        round_number: 1,
        created_at: "2026-01-01T00:00:30.000Z",
      }),
      makeComment({
        comment_id: "c-g-2",
        round_number: 2,
        created_at: "2026-01-01T00:03:00.000Z",
      }),
      makeComment({
        comment_id: "c-g-1",
        round_number: 1,
        created_at: "2026-01-01T00:00:00.000Z",
      }),
    ]);

    expect(grouped.general.map((entry) => entry.comment_id)).toEqual(["c-g-1", "c-g-2"]);
    expect(grouped.general.map((entry) => entry.thread_status)).toEqual([null, null]);
    expect(grouped.threads.map((thread) => thread.threadId)).toEqual(["t-1", "t-2"]);
    expect(grouped.threads.map((thread) => thread.status)).toEqual(["resolved", "open"]);
    expect(grouped.threads[0]?.paragraphId).toBe("p-1");
    expect(grouped.threads[0]?.comments.map((entry) => entry.comment_id)).toEqual([
      "c-t1-1",
      "c-t1-2",
    ]);
    expect(grouped.threads[1]?.comments.map((entry) => entry.comment_id)).toEqual(["c-t2"]);
  });

  it("讨论串状态取后端 thread_status 而非默认 open：缺失时保持 null", () => {
    const grouped = groupComments([
      makeComment({
        comment_id: "c-t1",
        thread_id: "t-1",
        paragraph_id: "p-1",
      }),
    ]);
    expect(grouped.threads[0]?.status).toBeNull();
    expect(threadActionLabel("resolved")).toBe("重新打开");
    expect(threadActionLabel("open")).toBe("标记已解决");
  });
});

describe("评论表单请求形状", () => {
  it("正文为空或仅空白时拒绝，thread_id 必须搭配 paragraph_id", () => {
    expect(commentDraftError(EMPTY_COMMENT_DRAFT)).toBe("请填写评论正文");
    expect(commentDraftError({ body: "   ", paragraphId: "", threadId: "" })).toBe(
      "请填写评论正文",
    );
    expect(commentDraftError({ body: "评论", paragraphId: "", threadId: "t-1" })).toBe(
      "填写讨论串 ID 时需同时填写段落 ID",
    );
    expect(commentDraftError({ body: "评论", paragraphId: "p-1", threadId: "t-1" })).toBeNull();
  });

  it("不发送空的可选字段，ID 去首尾空白保留正文原样", () => {
    expect(createCommentBody({ body: " 评论 ", paragraphId: "", threadId: "" })).toEqual({
      body: " 评论 ",
    });
    expect(
      Object.keys(createCommentBody({ body: " 评论 ", paragraphId: "", threadId: "" }) ?? {}),
    ).toEqual(["body"]);
    expect(createCommentBody({ body: "评论", paragraphId: " p-1 ", threadId: " t-1 " })).toEqual({
      body: "评论",
      paragraph_id: "p-1",
      thread_id: "t-1",
    });
  });

  it("POST .../comments 构造与空草稿返回 null", () => {
    expect(
      createCommentRequest("demo", "mr-1", { body: "评论", paragraphId: "", threadId: "" }),
    ).toEqual({
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/comments",
      body: { body: "评论" },
    });
    expect(
      createCommentRequest("demo", "mr-1", { body: "  ", paragraphId: "", threadId: "" }),
    ).toBeNull();
  });
});

describe("讨论串状态切换请求（03-frontend §8）", () => {
  it("open 与 resolved 互转，按钮文案对应「标记已解决 / 重新打开」", () => {
    expect(nextThreadStatus("open")).toBe("resolved");
    expect(nextThreadStatus("resolved")).toBe("open");
    expect(threadActionLabel("open")).toBe("标记已解决");
    expect(threadActionLabel("resolved")).toBe("重新打开");
  });

  it("PATCH .../threads/[threadId]，路径段 URL 编码", () => {
    expect(threadStatusRequest("a b", "m/1", "t/1", "resolved")).toEqual({
      method: "PATCH",
      path: "/api/projects/a%20b/merge-requests/m%2F1/threads/t%2F1",
      body: { status: "resolved" },
    });
  });
});
