import { describe, expect, it } from "vitest";

import { ErrorCodes, Event, Status, actorOf, planMerge } from "@server/domain";

import {
  NOW,
  makeApprovedMr,
  makeConflict,
  makeMain,
  makeMergeInput,
  makeMr,
  makeProject,
  makeSingleMemberProject,
} from "../../factories";

const project = makeProject();

describe("02 §5 ③ 锚点与主干 token", () => {
  it("缺 expected_main_revision_token 返回 missing_revision", () => {
    const decision = planMerge(
      makeMergeInput({ project, mr: makeApprovedMr({ project }), expectedMainRevisionToken: null }),
    );
    expect(decision).toMatchObject({
      outcome: "rejected",
      step: "anchor",
      code: ErrorCodes.MissingRevision,
    });
  });

  it("锚点落后主干且有交集：conflict_detected，状态迁 T8 approved_conflicted", () => {
    const decision = planMerge(
      makeMergeInput({
        project,
        mr: makeApprovedMr({ project }),
        main: makeMain({ token: "main-token-2" }),
        expectedMainRevisionToken: "main-token-2",
        conflict: makeConflict({
          mainChangedParagraphIds: ["p-1"],
          branchChangedParagraphIds: ["p-1"],
        }),
      }),
    );
    expect(decision).toMatchObject({
      outcome: "rejected",
      step: "anchor",
      code: ErrorCodes.ConflictDetected,
    });
    expect(decision.outcome === "rejected" ? decision.state : null).toMatchObject({
      transition: "T8",
      status: Status.ApprovedConflicted,
      roundNumber: 1,
    });
  });

  it("锚点落后主干且无交集：main_advanced，状态与轮次不变、锚点刷新", () => {
    const decision = planMerge(
      makeMergeInput({
        project,
        mr: makeApprovedMr({ project }),
        main: makeMain({ token: "main-token-2" }),
        expectedMainRevisionToken: "main-token-2",
        conflict: makeConflict({
          mainChangedParagraphIds: ["p-1"],
          branchChangedParagraphIds: ["p-2"],
        }),
      }),
    );
    expect(decision).toMatchObject({
      outcome: "rejected",
      step: "anchor",
      code: ErrorCodes.MainAdvanced,
    });
    expect(decision.outcome === "rejected" ? decision.state : null).toMatchObject({
      transition: "T8",
      status: Status.ApprovedPendingMerge,
      roundNumber: 1,
      approvedBaseToken: "main-token-2",
    });
  });

  it("锚点与主干一致但客户端 token 不匹配：main_advanced，不重算冲突", () => {
    const decision = planMerge(
      makeMergeInput({
        project,
        mr: makeApprovedMr({ project }),
        expectedMainRevisionToken: "stale-token",
        conflict: makeConflict({
          mainChangedParagraphIds: ["p-1"],
          branchChangedParagraphIds: ["p-1"],
        }),
      }),
    );
    expect(decision).toEqual({
      outcome: "rejected",
      step: "anchor",
      code: ErrorCodes.MainAdvanced,
      state: null,
    });
  });
});

describe("02 §5 ④ 条件 UPDATE 与重试", () => {
  it("影响 0 行且首次尝试：要求重试一次", () => {
    const decision = planMerge(
      makeMergeInput({
        project,
        mr: makeApprovedMr({ project }),
        conditionalUpdateAffectedRows: 0,
        attempt: 0,
      }),
    );
    expect(decision).toEqual({ outcome: "retry", step: "conditional_update", nextAttempt: 1 });
  });

  it("影响 0 行且已重试过：invalid_transition", () => {
    const decision = planMerge(
      makeMergeInput({
        project,
        mr: makeApprovedMr({ project }),
        conditionalUpdateAffectedRows: 0,
        attempt: 1,
      }),
    );
    expect(decision).toMatchObject({
      outcome: "rejected",
      step: "conditional_update",
      code: ErrorCodes.InvalidTransition,
    });
  });
});

describe("成功路径", () => {
  it("T10：merged、版本号与 token 前进、通知发起人 + 审稿人", () => {
    const decision = planMerge(
      makeMergeInput({
        project,
        mr: makeApprovedMr({ project }),
        nextMainRevisionToken: "main-token-2",
        conflict: makeConflict({ branchChangedParagraphIds: ["p-1", "p-2"] }),
      }),
    );
    expect(decision.outcome).toBe("completed");
    if (decision.outcome !== "completed") {
      return;
    }
    expect(decision.transition).toBe("T10");
    expect(decision.result).toEqual({
      status: Status.Merged,
      versionNo: 2,
      mainRevisionToken: "main-token-2",
      mergeSnapshot: {
        versionNo: 2,
        mainRevisionSeq: 2,
        mainRevisionToken: "main-token-2",
        mergedAt: NOW,
        paragraphIds: ["p-1", "p-2"],
      },
    });
    expect(decision.notifications).toEqual([
      {
        eventType: Event.Merged,
        audience: "project",
        recipientIds: ["u-author", "u-reviewer"],
        permanent: true,
        aggregate: false,
      },
    ]);
  });

  it("T11：自审态合并成功且不产生通知", () => {
    const solo = makeSingleMemberProject({ userId: "u-owner" });
    const selfMr = makeMr({
      project: solo,
      authorId: "u-owner",
      status: Status.ApprovedSelf,
      approvedBaseToken: solo.mainRevisionToken,
    });
    const decision = planMerge(
      makeMergeInput({
        project: solo,
        mr: selfMr,
        actor: actorOf("u-owner"),
        expectedMainRevisionToken: solo.mainRevisionToken,
      }),
    );
    expect(decision.outcome).toBe("completed");
    expect(decision.outcome === "completed" ? decision.transition : null).toBe("T11");
    expect(decision.outcome === "completed" ? decision.notifications : null).toEqual([]);
  });
});
