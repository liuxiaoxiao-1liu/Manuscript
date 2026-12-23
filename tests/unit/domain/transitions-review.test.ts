import { describe, expect, it } from "vitest";

import { ErrorCodes, Event, Status, evaluateTransition } from "@server/domain";

import {
  authorActor,
  makeApprovedMr,
  makeConflict,
  makeInReviewMr,
  makeMain,
  makeMr,
  makeProject,
  makeTransitionInput,
  ownerActor,
  reviewerActor,
} from "../../factories";

const project = makeProject();

describe("T7 审稿人通过", () => {
  const mr = makeInReviewMr({ project });

  it("无交集：approved_pending_merge、写入锚点、通知主编 approved", () => {
    const decision = evaluateTransition(
      "T7",
      makeTransitionInput({ project, mr, actor: reviewerActor(), conflict: makeConflict() }),
    );
    expect(decision.next).toMatchObject({
      status: Status.ApprovedPendingMerge,
      approvedBaseToken: "main-token-1",
      roundNumber: 1,
    });
    expect(decision.notifications).toEqual([
      {
        eventType: Event.Approved,
        audience: "project",
        recipientIds: ["u-owner"],
        permanent: false,
        aggregate: false,
      },
    ]);
  });

  it("有交集：直接 approved_conflicted，发 conflict_detected 不发 approved", () => {
    const decision = evaluateTransition(
      "T7",
      makeTransitionInput({
        project,
        mr,
        actor: reviewerActor(),
        conflict: makeConflict({
          mainChangedParagraphIds: ["p-1", "p-2"],
          branchChangedParagraphIds: ["p-2"],
        }),
      }),
    );
    expect(decision.next).toMatchObject({ status: Status.ApprovedConflicted });
    expect(decision.notifications).toEqual([
      {
        eventType: Event.ConflictDetected,
        audience: "project",
        recipientIds: ["u-author", "u-owner"],
        permanent: false,
        aggregate: false,
      },
    ]);
  });

  it("非被指派审稿人通过返回 forbidden", () => {
    const decision = evaluateTransition(
      "T7",
      makeTransitionInput({ project, mr, actor: ownerActor(), conflict: makeConflict() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.Forbidden });
  });

  it("缺少主干行锁内的冲突探针返回 invalid_transition（02 §5 ③）", () => {
    const decision = evaluateTransition(
      "T7",
      makeTransitionInput({ project, mr, actor: reviewerActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });

  it("越状态调用返回 invalid_transition", () => {
    const decision = evaluateTransition(
      "T7",
      makeTransitionInput({
        project,
        mr: makeMr({ project, status: Status.InReviewAwaitingAuthor, assigneeId: "u-reviewer" }),
        actor: reviewerActor(),
        conflict: makeConflict(),
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });
});

describe("T8 系统扫描（主干推进后）", () => {
  const approved = makeApprovedMr({ project });

  it("有交集：迁 approved_conflicted 并通知主编 + 发起人", () => {
    const decision = evaluateTransition(
      "T8",
      makeTransitionInput({
        project,
        mr: approved,
        main: makeMain({ token: "main-token-2" }),
        conflict: makeConflict({
          mainChangedParagraphIds: ["p-9"],
          branchChangedParagraphIds: ["p-9"],
        }),
      }),
    );
    expect(decision.allowed).toBe(true);
    expect(decision.next).toMatchObject({
      status: Status.ApprovedConflicted,
      roundNumber: 1,
    });
    expect(decision.notifications[0]?.eventType).toBe(Event.ConflictDetected);
    expect(decision.notifications[0]?.recipientIds).toEqual(["u-author", "u-owner"]);
  });

  it("无交集：状态与轮次不变，只刷新锚点，不发通知", () => {
    const decision = evaluateTransition(
      "T8",
      makeTransitionInput({
        project,
        mr: approved,
        main: makeMain({ token: "main-token-2" }),
        conflict: makeConflict({
          mainChangedParagraphIds: ["p-9"],
          branchChangedParagraphIds: ["p-1"],
        }),
      }),
    );
    expect(decision.allowed).toBe(true);
    expect(decision.next).toMatchObject({
      status: Status.ApprovedPendingMerge,
      roundNumber: 1,
      approvedBaseToken: "main-token-2",
    });
    expect(decision.notifications).toEqual([]);
  });

  it("锚点已等于当前主干 token 时不属于 T8 候选，返回 invalid_transition", () => {
    const decision = evaluateTransition(
      "T8",
      makeTransitionInput({ project, mr: approved, conflict: makeConflict() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });

  it("锚点为空的已通过 MR 也走 invalid_transition（02 §3 T8 候选谓词）", () => {
    const decision = evaluateTransition(
      "T8",
      makeTransitionInput({
        project,
        mr: { ...approved, approvedBaseToken: null },
        main: makeMain({ token: "main-token-2" }),
        conflict: makeConflict(),
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });
});

describe("T9 解决冲突后重新提交", () => {
  const conflicted = makeMr({
    project,
    status: Status.ApprovedConflicted,
    assigneeId: "u-reviewer",
    roundNumber: 2,
    approvedBaseToken: "main-token-1",
  });

  it("合法路径：回到待我审、轮次 +1、锚点清空、作废 T9、冲突通知失效", () => {
    const decision = evaluateTransition(
      "T9",
      makeTransitionInput({ project, mr: conflicted, actor: authorActor() }),
    );
    expect(decision.next).toMatchObject({
      status: Status.InReviewAwaitingReviewer,
      roundNumber: 3,
      approvedBaseToken: null,
      assigneeId: "u-reviewer",
    });
    expect(decision.effects).toEqual([
      { type: "void_rounds", roundNumbers: [2], voidedByEvent: "T9" },
      { type: "create_round", roundNumber: 3 },
      { type: "invalidate_notifications", eventTypes: [Event.ConflictDetected] },
    ]);
    expect(decision.notifications[0]?.eventType).toBe(Event.Resubmitted);
    expect(decision.notifications[0]?.recipientIds).toEqual(["u-reviewer"]);
  });

  it("审稿人代为解决返回 forbidden", () => {
    const decision = evaluateTransition(
      "T9",
      makeTransitionInput({ project, mr: conflicted, actor: reviewerActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.Forbidden });
  });

  it("已通过待合并状态调用返回 invalid_transition", () => {
    const decision = evaluateTransition(
      "T9",
      makeTransitionInput({ project, mr: makeApprovedMr({ project }), actor: authorActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });
});
