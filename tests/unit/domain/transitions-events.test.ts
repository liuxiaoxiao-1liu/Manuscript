import { describe, expect, it } from "vitest";

import { ErrorCodes, Status, evaluateTransition } from "@server/domain";

import {
  makeApprovedMr,
  makeConflict,
  makeMain,
  makeMr,
  makeProject,
  makeTransitionInput,
  ownerActor,
} from "../../factories";

const project = makeProject();

describe("N1 / N2 非迁移事件", () => {
  it("N1：主干推进但无交集，409 main_advanced，状态与轮次不变、锚点刷新", () => {
    const decision = evaluateTransition(
      "N1",
      makeTransitionInput({
        project,
        mr: makeApprovedMr({ project }),
        main: makeMain({ token: "main-token-2" }),
        conflict: makeConflict({
          mainChangedParagraphIds: ["p-1"],
          branchChangedParagraphIds: ["p-2"],
        }),
      }),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe(ErrorCodes.MainAdvanced);
    expect(decision.next).toMatchObject({
      status: Status.ApprovedPendingMerge,
      roundNumber: 1,
      approvedBaseToken: "main-token-2",
    });
  });

  it("N1 非法：有交集时应返回 conflict_detected，不属于 N1", () => {
    const decision = evaluateTransition(
      "N1",
      makeTransitionInput({
        project,
        mr: makeApprovedMr({ project }),
        main: makeMain({ token: "main-token-2" }),
        conflict: makeConflict({
          mainChangedParagraphIds: ["p-1"],
          branchChangedParagraphIds: ["p-1"],
        }),
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });

  it("N2：已合并重放返回首次结果语义，不产生第二个版本", () => {
    const merged = makeMr({ project, status: Status.Merged });
    const decision = evaluateTransition(
      "N2",
      makeTransitionInput({ project, mr: merged, actor: ownerActor() }),
    );
    expect(decision.allowed).toBe(true);
    expect(decision.next).toMatchObject({ status: Status.Merged });
    expect(decision.effects).toEqual([]);
    expect(decision.notifications).toEqual([]);
  });

  it("N2 非法：非 merged 状态返回 invalid_transition", () => {
    const decision = evaluateTransition(
      "N2",
      makeTransitionInput({ project, mr: makeApprovedMr({ project }), actor: ownerActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });
});
