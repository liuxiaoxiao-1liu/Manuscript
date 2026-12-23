import { describe, expect, it } from "vitest";

import { resolveMrEntries, type MrEntry, type MrEntryId } from "../../../../app/shared/mr/actions";
import type { ViewerRelation } from "../../../../app/shared/api/types";
import type { MrStatus } from "@contracts/enums";

const ids = (entries: MrEntry[]): MrEntryId[] => entries.map((entry) => entry.id);

/**
 * 03-frontend §2 状态 × 身份表格的逐格断言。
 * 期望值是该格「能看到的入口」；只读详情、工作台列表行、不可见一律为空数组。
 */
const CELL_CASES: ReadonlyArray<readonly [MrStatus, ViewerRelation, readonly MrEntryId[]]> = [
  ["pending_assignment", "owner", ["assign-reviewer", "close"]],
  ["pending_assignment", "author", ["manage-collaborators", "withdraw"]],
  ["pending_assignment", "collaborator", []],
  ["pending_assignment", "assignee", []],
  ["pending_assignment", "reader", []],
  ["in_review_awaiting_reviewer", "owner", ["revoke-assignment", "reassign", "close"]],
  ["in_review_awaiting_reviewer", "author", ["manage-collaborators", "withdraw"]],
  ["in_review_awaiting_reviewer", "collaborator", []],
  ["in_review_awaiting_reviewer", "assignee", ["approve", "request-changes", "reject-assignment"]],
  ["in_review_awaiting_reviewer", "reader", []],
  ["in_review_awaiting_author", "owner", ["revoke-assignment", "reassign", "close"]],
  ["in_review_awaiting_author", "author", ["resubmit", "manage-collaborators", "withdraw"]],
  ["in_review_awaiting_author", "collaborator", []],
  ["in_review_awaiting_author", "assignee", []],
  ["in_review_awaiting_author", "reader", []],
  ["approved_pending_merge", "owner", ["merge", "return", "close"]],
  ["approved_pending_merge", "author", ["manage-collaborators", "withdraw"]],
  ["approved_pending_merge", "collaborator", []],
  ["approved_pending_merge", "assignee", []],
  ["approved_pending_merge", "reader", []],
  ["approved_conflicted", "owner", ["return", "close"]],
  ["approved_conflicted", "author", ["resolve-and-resubmit", "manage-collaborators", "withdraw"]],
  ["approved_conflicted", "collaborator", []],
  ["approved_conflicted", "assignee", []],
  ["approved_conflicted", "reader", []],
  ["approved_self", "owner", ["merge", "close"]],
  ["approved_self", "author", ["merge", "close"]],
  ["approved_self", "collaborator", []],
  ["approved_self", "assignee", []],
  ["approved_self", "reader", []],
  ["merged", "owner", []],
  ["merged", "author", []],
  ["merged", "collaborator", []],
  ["merged", "assignee", []],
  ["merged", "reader", []],
  ["closed", "owner", []],
  ["closed", "author", []],
  ["closed", "collaborator", []],
  ["closed", "assignee", []],
  ["closed", "reader", []],
];

describe("resolveMrEntries 03 §2 状态 × 身份", () => {
  it.each(CELL_CASES)("状态 %s × 身份 %s 只出现表中的入口", (status, relation, expected) => {
    expect(ids(resolveMrEntries({ status, viewerRelation: relation }))).toEqual(expected);
  });

  it("没有多出来的入口：主编在待指派只有指派与关闭", () => {
    const entries = resolveMrEntries({ status: "pending_assignment", viewerRelation: "owner" });
    expect(entries).toEqual([
      { id: "assign-reviewer", label: "指派审稿人", tone: "primary" },
      { id: "close", label: "关闭", tone: "danger" },
    ]);
  });

  it("审稿人在待我审拿到通过 / 请求修改 / 拒绝指派", () => {
    expect(
      resolveMrEntries({ status: "in_review_awaiting_reviewer", viewerRelation: "assignee" }),
    ).toEqual([
      { id: "approve", label: "通过", tone: "primary" },
      { id: "request-changes", label: "请求修改", tone: "danger" },
      { id: "reject-assignment", label: "拒绝指派", tone: "neutral" },
    ]);
  });

  it("发起人在待我修改才能看到重新提交", () => {
    expect(
      ids(resolveMrEntries({ status: "in_review_awaiting_author", viewerRelation: "author" })),
    ).toContain("resubmit");
    expect(
      ids(resolveMrEntries({ status: "in_review_awaiting_reviewer", viewerRelation: "author" })),
    ).not.toContain("resubmit");
  });

  it("冲突态主编只有退回与关闭，没有合并", () => {
    const entryIds = ids(
      resolveMrEntries({ status: "approved_conflicted", viewerRelation: "owner" }),
    );
    expect(entryIds).toEqual(["return", "close"]);
    expect(entryIds).not.toContain("merge");
  });

  it("终态没有任何可点击入口", () => {
    expect(ids(resolveMrEntries({ status: "merged", viewerRelation: "author" }))).toEqual([]);
    expect(ids(resolveMrEntries({ status: "closed", viewerRelation: "owner" }))).toEqual([]);
  });
});

describe("resolveMrEntries 03 §3 身份叠加", () => {
  it("发起人 + 主编只保留一个结束合并请求入口", () => {
    const entries = resolveMrEntries({
      status: "approved_pending_merge",
      viewerRelation: ["author", "owner"],
    });
    expect(ids(entries)).toEqual([
      "merge",
      "return",
      "manage-collaborators",
      "end-request-withdraw",
    ]);
    const endEntries = entries.filter((entry) => entry.label === "结束合并请求");
    expect(endEntries).toHaveLength(1);
    expect(endEntries[0]?.id).toBe("end-request-withdraw");
    expect(endEntries[0]?.tone).toBe("danger");
    expect(ids(entries)).not.toContain("withdraw");
    expect(ids(entries)).not.toContain("close");
  });

  it("发起人 + 主编的自审走关闭语义，且抑制撤销指派与改派", () => {
    const entries = resolveMrEntries({
      status: "approved_self",
      viewerRelation: ["author", "owner"],
    });
    expect(entries).toEqual([
      { id: "merge", label: "合并", tone: "primary" },
      { id: "end-request-close", label: "结束合并请求", tone: "danger" },
    ]);

    const reviewEntries = resolveMrEntries({
      status: "in_review_awaiting_reviewer",
      viewerRelation: ["author", "owner"],
    });
    expect(ids(reviewEntries)).not.toContain("revoke-assignment");
    expect(ids(reviewEntries)).not.toContain("reassign");
    expect(ids(reviewEntries)).toEqual(["manage-collaborators", "end-request-withdraw"]);
  });

  it("发起人 + 主编仍保留指派审稿人与合并，否则流程无法推进", () => {
    expect(
      ids(resolveMrEntries({ status: "pending_assignment", viewerRelation: ["author", "owner"] })),
    ).toEqual(["assign-reviewer", "manage-collaborators", "end-request-withdraw"]);
    expect(
      ids(resolveMrEntries({ status: "approved_self", viewerRelation: ["author", "owner"] })),
    ).toContain("merge");
  });

  it("审稿人 + 主编：以审稿人视角呈现，裁决区照常显示", () => {
    expect(
      ids(
        resolveMrEntries({
          status: "in_review_awaiting_reviewer",
          viewerRelation: ["assignee", "owner"],
        }),
      ),
    ).toEqual([
      "revoke-assignment",
      "reassign",
      "approve",
      "request-changes",
      "reject-assignment",
      "close",
    ]);
  });

  it("发起人 > 协作者 > 被指派审稿人 > 主编：不会出现的叠加按高优先级取视角", () => {
    expect(
      ids(
        resolveMrEntries({
          status: "in_review_awaiting_reviewer",
          viewerRelation: ["author", "assignee"],
        }),
      ),
    ).toEqual(["manage-collaborators", "withdraw"]);
    expect(
      ids(
        resolveMrEntries({
          status: "in_review_awaiting_reviewer",
          viewerRelation: ["collaborator", "owner"],
        }),
      ),
    ).toEqual([]);
    expect(
      ids(
        resolveMrEntries({
          status: "in_review_awaiting_reviewer",
          viewerRelation: ["collaborator", "assignee"],
        }),
      ),
    ).toEqual([]);
  });

  it("读者拿不到任何入口", () => {
    expect(
      ids(resolveMrEntries({ status: "approved_pending_merge", viewerRelation: "reader" })),
    ).toEqual([]);
  });
});
