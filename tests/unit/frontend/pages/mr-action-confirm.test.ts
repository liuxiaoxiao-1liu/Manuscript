import { describe, expect, it } from "vitest";

import {
  CONFIRM_CLOSE,
  CONFIRM_MERGE_SELF_REVIEW,
  CONFIRM_MERGE_SELF_REVIEWED,
  CONFIRM_REMOVE_COLLABORATOR,
  CONFIRM_RETURN,
  CONFIRM_WITHDRAW,
  entryConfirmMessage,
  mergeConfirmMessage,
} from "../../../../app/features/mr/action-confirm";

describe("04-uiux §3.5 二次确认文案逐字对齐", () => {
  it("六类确认文案与文档一致", () => {
    expect(CONFIRM_WITHDRAW).toBe("撤回后该合并请求将关闭，且不能重新打开。分支内容会保留。");
    expect(CONFIRM_CLOSE).toBe("关闭后不能重新打开，如需继续请新建合并请求。");
    expect(CONFIRM_RETURN).toBe("退回会作废审稿人已给出的通过，并进入新一轮评审。");
    expect(CONFIRM_MERGE_SELF_REVIEW).toBe(
      "这是单人项目的自审请求，合并后内容将直接发布到公开页。",
    );
    expect(CONFIRM_MERGE_SELF_REVIEWED).toBe("你正在合并自己审阅通过的请求。");
    expect(CONFIRM_REMOVE_COLLABORATOR).toBe("移除后对方将立即失去该合并请求的访问权限。");
  });
});

describe("entryConfirmMessage 触发条件", () => {
  const base = { status: "approved_pending_merge" as const, viewerRelations: ["owner"] as const };

  it("撤回与结束合并请求（撤回语义）都要求确认", () => {
    expect(entryConfirmMessage("withdraw", base)).toBe(CONFIRM_WITHDRAW);
    expect(entryConfirmMessage("end-request-withdraw", base)).toBe(CONFIRM_WITHDRAW);
  });

  it("关闭与结束合并请求（关闭语义）都要求确认", () => {
    expect(entryConfirmMessage("close", base)).toBe(CONFIRM_CLOSE);
    expect(entryConfirmMessage("end-request-close", base)).toBe(CONFIRM_CLOSE);
  });

  it("退回要求确认", () => {
    expect(
      entryConfirmMessage("return", { status: "approved_conflicted", viewerRelations: ["owner"] }),
    ).toBe(CONFIRM_RETURN);
  });

  it("普通入口不弹二次确认", () => {
    expect(entryConfirmMessage("approve", base)).toBeNull();
    expect(entryConfirmMessage("request-changes", base)).toBeNull();
    expect(entryConfirmMessage("resubmit", base)).toBeNull();
    expect(entryConfirmMessage("resolve-and-resubmit", base)).toBeNull();
    expect(entryConfirmMessage("manage-collaborators", base)).toBeNull();
    expect(entryConfirmMessage("assign-reviewer", base)).toBeNull();
  });
});

describe("mergeConfirmMessage 合并二次确认条件", () => {
  it("自审态（approved_self）必弹自审确认", () => {
    expect(
      mergeConfirmMessage({ status: "approved_self", viewerRelations: ["author", "owner"] }),
    ).toBe(CONFIRM_MERGE_SELF_REVIEW);
  });

  it("审稿人 + 主编（非发起人）弹「合并自己审阅通过的请求」", () => {
    expect(
      mergeConfirmMessage({
        status: "approved_pending_merge",
        viewerRelations: ["assignee", "owner"],
      }),
    ).toBe(CONFIRM_MERGE_SELF_REVIEWED);
  });

  it("单纯主编或审稿人不弹合并确认", () => {
    expect(
      mergeConfirmMessage({ status: "approved_pending_merge", viewerRelations: ["owner"] }),
    ).toBeNull();
    expect(
      mergeConfirmMessage({ status: "approved_pending_merge", viewerRelations: ["assignee"] }),
    ).toBeNull();
  });

  it("发起人 + 主编叠加时以发起人视角呈现，不走审稿人确认", () => {
    expect(
      mergeConfirmMessage({
        status: "approved_pending_merge",
        viewerRelations: ["author", "owner"],
      }),
    ).toBeNull();
    expect(
      mergeConfirmMessage({
        status: "approved_pending_merge",
        viewerRelations: ["author", "owner", "assignee"],
      }),
    ).toBeNull();
  });

  it("entryConfirmMessage 对 merge 委托给 mergeConfirmMessage", () => {
    expect(
      entryConfirmMessage("merge", {
        status: "approved_self",
        viewerRelations: ["author", "owner"],
      }),
    ).toBe(CONFIRM_MERGE_SELF_REVIEW);
    expect(
      entryConfirmMessage("merge", {
        status: "approved_pending_merge",
        viewerRelations: ["assignee", "owner"],
      }),
    ).toBe(CONFIRM_MERGE_SELF_REVIEWED);
    expect(
      entryConfirmMessage("merge", {
        status: "approved_pending_merge",
        viewerRelations: ["owner"],
      }),
    ).toBeNull();
  });
});
