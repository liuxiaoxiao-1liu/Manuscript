import { describe, expect, it } from "vitest";

import { ErrorCodes, MERGE_LOCK_ORDER, Status, actorOf, planMerge } from "@server/domain";

import {
  NOW,
  authorActor,
  makeApprovedMr,
  makeConflict,
  makeMain,
  makeMergeInput,
  makeMr,
  makeProject,
  makeSingleMemberProject,
  outsiderActor,
  ownerActor,
} from "../../factories";

const project = makeProject();

describe("02 §5 锁序与前置守卫", () => {
  it("锁序固定为 项目行 → MR 行 → 主干行", () => {
    expect(MERGE_LOCK_ORDER).toEqual(["project", "merge_request", "main_revision"]);
  });

  it("不可见 MR 返回 not_found（不变量 5 / 01 §8）", () => {
    const decision = planMerge(
      makeMergeInput({ project, actor: outsiderActor(), mr: makeApprovedMr({ project }) }),
    );
    expect(decision).toMatchObject({
      outcome: "rejected",
      step: "permission",
      code: ErrorCodes.NotFound,
    });
  });

  it("非主编合并返回 forbidden", () => {
    const decision = planMerge(
      makeMergeInput({ project, actor: authorActor(), mr: makeApprovedMr({ project }) }),
    );
    expect(decision).toMatchObject({
      outcome: "rejected",
      step: "permission",
      code: ErrorCodes.Forbidden,
    });
  });

  it("归档项目返回 project_archived", () => {
    const archived = makeProject({ archived: true });
    const decision = planMerge(
      makeMergeInput({
        project: archived,
        actor: ownerActor(),
        mr: makeApprovedMr({ project: archived }),
      }),
    );
    expect(decision).toMatchObject({ code: ErrorCodes.ProjectArchived });
  });
});

describe("02 §5 ① 幂等回放", () => {
  it("命中幂等记录时原样返回首次结果，不重新合并", () => {
    const result = {
      status: Status.Merged,
      versionNo: 7,
      mainRevisionToken: "main-token-7",
      mergeSnapshot: {
        versionNo: 7,
        mainRevisionSeq: 7,
        mainRevisionToken: "main-token-7",
        mergedAt: NOW,
        paragraphIds: ["p-1"],
      },
    };
    const decision = planMerge(
      makeMergeInput({
        project,
        mr: makeMr({ project, status: Status.Merged }),
        replay: { clientRequestId: "req-1", result },
        clientRequestId: "req-1",
      }),
    );
    expect(decision).toEqual({ outcome: "replayed", step: "idempotency", result });
  });

  it("幂等记录超期（未命中）且 MR 已合并：用 merge_snapshot 返回同形结果", () => {
    const merged = makeMr({
      project,
      status: Status.Merged,
      mergeSnapshot: {
        versionNo: 3,
        mainRevisionSeq: 3,
        mainRevisionToken: "main-token-3",
        mergedAt: NOW,
        paragraphIds: ["p-1"],
      },
    });
    const decision = planMerge(makeMergeInput({ project, mr: merged, replay: null }));
    expect(decision).toEqual({
      outcome: "replayed",
      step: "state",
      result: {
        status: Status.Merged,
        versionNo: 3,
        mainRevisionToken: "main-token-3",
        mergeSnapshot: merged.mergeSnapshot,
      },
    });
  });

  it("同 client_request_id 重放主干只前进 1：结果版本号来自首次结果", () => {
    const first = planMerge(
      makeMergeInput({
        project,
        mr: makeApprovedMr({ project }),
        clientRequestId: "req-2",
        nextMainRevisionToken: "main-token-2",
      }),
    );
    if (first.outcome !== "completed") {
      throw new Error("首次合并应成功");
    }
    expect(first.result.versionNo).toBe(2);

    const replayed = planMerge(
      makeMergeInput({
        project,
        mr: makeMr({ project, status: Status.Merged }),
        clientRequestId: "req-2",
        replay: { clientRequestId: "req-2", result: first.result },
        main: makeMain({ seq: 2, token: "main-token-2", versionNo: 2 }),
      }),
    );
    expect(replayed).toEqual({
      outcome: "replayed",
      step: "idempotency",
      result: first.result,
    });
  });
});

describe("02 §5 ② 状态复检", () => {
  it("closed 返回 invalid_transition", () => {
    const decision = planMerge(
      makeMergeInput({ project, mr: makeMr({ project, status: Status.Closed }) }),
    );
    expect(decision).toMatchObject({
      outcome: "rejected",
      step: "state",
      code: ErrorCodes.InvalidTransition,
    });
  });

  it("不在 {approved_pending_merge, approved_self} 返回 invalid_transition", () => {
    const decision = planMerge(
      makeMergeInput({ project, mr: makeMr({ project, status: Status.InReviewAwaitingReviewer }) }),
    );
    expect(decision).toMatchObject({
      outcome: "rejected",
      step: "state",
      code: ErrorCodes.InvalidTransition,
    });
  });

  it("approved_pending_merge 且 approved_base_token 为 NULL：invalid_transition，状态不变", () => {
    const decision = planMerge(
      makeMergeInput({
        project,
        mr: makeApprovedMr({ project, approvedBaseToken: null }),
        main: makeMain({ token: "main-token-2" }),
        expectedMainRevisionToken: "main-token-2",
        conflict: makeConflict({
          mainChangedParagraphIds: ["p-1"],
          branchChangedParagraphIds: ["p-1"],
        }),
      }),
    );
    expect(decision).toEqual({
      outcome: "rejected",
      step: "state",
      code: ErrorCodes.InvalidTransition,
      state: null,
    });
  });

  it("approved_self 且 approved_base_token 为 NULL：invalid_transition，不走 T8", () => {
    const solo = makeSingleMemberProject({ userId: "u-owner" });
    const selfMr = makeMr({
      project: solo,
      authorId: "u-owner",
      status: Status.ApprovedSelf,
      approvedBaseToken: null,
    });
    const decision = planMerge(
      makeMergeInput({
        project: solo,
        mr: selfMr,
        actor: actorOf("u-owner"),
        expectedMainRevisionToken: solo.mainRevisionToken,
        conflict: makeConflict({
          mainChangedParagraphIds: ["p-1"],
          branchChangedParagraphIds: ["p-1"],
        }),
      }),
    );
    expect(decision).toEqual({
      outcome: "rejected",
      step: "state",
      code: ErrorCodes.InvalidTransition,
      state: null,
    });
  });

  it("approved_self 但资格复核失败：409 self_review_no_longer_valid 并走 T16a", () => {
    const selfMr = makeMr({
      project,
      authorId: "u-owner",
      status: Status.ApprovedSelf,
      approvedBaseToken: "main-token-1",
    });
    const decision = planMerge(makeMergeInput({ project, mr: selfMr }));
    expect(decision).toMatchObject({
      outcome: "rejected",
      step: "state",
      code: ErrorCodes.SelfReviewNoLongerValid,
    });
    expect(decision.outcome === "rejected" ? decision.state : null).toMatchObject({
      transition: "T16a",
      status: Status.PendingAssignment,
      roundNumber: 2,
      wasSelfReview: true,
    });
  });
});
