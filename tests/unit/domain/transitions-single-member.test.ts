import { describe, expect, it } from "vitest";

import {
  ErrorCodes,
  Status,
  actorOf,
  checkSelfReviewEligibility,
  evaluateTransition,
  orderForSingleMemberSweep,
  pickSingleMemberSurvivor,
  singleMemberCandidates,
} from "@server/domain";

import {
  LATER,
  NOW,
  makeMr,
  makeProject,
  makeSingleMemberProject,
  makeTransitionInput,
} from "../../factories";

describe("T19 成员降为 1 且发起人为唯一成员", () => {
  it("合法路径：进入 approved_self、写锚点并置 was_self_review", () => {
    const solo = makeSingleMemberProject({ userId: "u-solo" });
    const decision = evaluateTransition(
      "T19",
      makeTransitionInput({
        project: solo,
        mr: makeMr({ project: solo, authorId: "u-solo" }),
        actor: actorOf("u-solo"),
      }),
    );
    expect(decision.allowed).toBe(true);
    expect(decision.next).toMatchObject({
      status: Status.ApprovedSelf,
      approvedBaseToken: "main-token-1",
      roundNumber: 1,
      wasSelfReview: true,
    });
  });

  it("T19 置 was_self_review = true，经 T11 合并终态仍为 true", () => {
    const solo = makeSingleMemberProject({ userId: "u-solo" });
    const selfDecision = evaluateTransition(
      "T19",
      makeTransitionInput({
        project: solo,
        mr: makeMr({ project: solo, authorId: "u-solo" }),
        actor: actorOf("u-solo"),
      }),
    );
    expect(selfDecision.next?.wasSelfReview).toBe(true);

    const approvedSelf = makeMr({
      project: solo,
      authorId: "u-solo",
      status: Status.ApprovedSelf,
      approvedBaseToken: solo.mainRevisionToken,
      wasSelfReview: selfDecision.next?.wasSelfReview ?? false,
    });
    const merged = evaluateTransition(
      "T11",
      makeTransitionInput({
        project: solo,
        mr: approvedSelf,
        actor: actorOf("u-solo"),
        params: { expectedMainRevisionToken: solo.mainRevisionToken },
      }),
    );
    expect(merged.allowed).toBe(true);
    expect(merged.next).toMatchObject({
      status: Status.Merged,
      wasSelfReview: true,
    });
  });

  it("成员数 > 1 返回 invalid_transition", () => {
    const project = makeProject();
    const decision = evaluateTransition(
      "T19",
      makeTransitionInput({ project, mr: makeMr({ project }), actor: actorOf("u-owner") }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });

  it("唯一成员不是发起人时返回 invalid_transition（不变量 2）", () => {
    const solo = makeSingleMemberProject({ userId: "u-solo" });
    const decision = evaluateTransition(
      "T19",
      makeTransitionInput({
        project: solo,
        mr: makeMr({ project: solo, authorId: "u-other" }),
        actor: actorOf("u-solo"),
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });
});

describe("T21 单人项目多条未结 MR 的候选集与排序", () => {
  const solo = makeSingleMemberProject({ userId: "u-solo" });

  it("created_at 升序、同刻按 id 字典序", () => {
    const early = makeMr({ project: solo, createdAt: NOW, id: "mr-b" });
    const sameTime = makeMr({ project: solo, createdAt: NOW, id: "mr-a" });
    const late = makeMr({ project: solo, createdAt: LATER, id: "mr-0" });

    expect(orderForSingleMemberSweep([late, early, sameTime]).map((mr) => mr.id)).toEqual([
      "mr-a",
      "mr-b",
      "mr-0",
    ]);
    expect(orderForSingleMemberSweep([])).toEqual([]);
  });

  it("候选集只含发起人 = 唯一成员的未结 MR", () => {
    const mine = makeMr({ project: solo, id: "mr-mine", authorId: "u-solo" });
    const others = makeMr({ project: solo, id: "mr-other", authorId: "u-author" });
    const closedMine = makeMr({
      project: solo,
      id: "mr-closed",
      authorId: "u-solo",
      status: Status.Closed,
    });

    expect(singleMemberCandidates(solo, [mine, others, closedMine]).map((mr) => mr.id)).toEqual([
      "mr-mine",
    ]);
    expect(pickSingleMemberSurvivor(solo, [others])).toBeNull();
    expect(pickSingleMemberSurvivor(makeProject(), [mine])).toBeNull();
  });

  it("候选集最早一条走 T19，其余候选走 T17", () => {
    const survivor = makeMr({ project: solo, id: "mr-1", authorId: "u-solo", createdAt: NOW });
    const other = makeMr({ project: solo, id: "mr-2", authorId: "u-solo", createdAt: LATER });
    const openMrs = [survivor, other];

    const first = evaluateTransition(
      "T21",
      makeTransitionInput({ project: solo, mr: survivor, actor: actorOf("u-solo"), openMrs }),
    );
    const second = evaluateTransition(
      "T21",
      makeTransitionInput({ project: solo, mr: other, actor: actorOf("u-solo"), openMrs }),
    );

    expect(first.allowed).toBe(true);
    expect(first.next).toMatchObject({
      status: Status.ApprovedSelf,
      closeReason: null,
      approvedBaseToken: solo.mainRevisionToken,
    });
    expect(second.allowed).toBe(true);
    expect(second.next).toMatchObject({
      status: Status.Closed,
      closeReason: "system_closed",
    });
  });

  it("最早未结 MR 的发起人不是唯一成员时走 T17，唯一成员的 MR 走 T19", () => {
    const earliest = makeMr({ project: solo, id: "mr-1", authorId: "u-author", createdAt: NOW });
    const mine = makeMr({ project: solo, id: "mr-2", authorId: "u-solo", createdAt: LATER });
    const openMrs = [earliest, mine];

    const closed = evaluateTransition(
      "T21",
      makeTransitionInput({ project: solo, mr: earliest, actor: actorOf("u-solo"), openMrs }),
    );
    const selfReviewed = evaluateTransition(
      "T21",
      makeTransitionInput({ project: solo, mr: mine, actor: actorOf("u-solo"), openMrs }),
    );

    expect(closed.code).toBeNull();
    expect(closed.next).toMatchObject({ status: Status.Closed, closeReason: "system_closed" });
    expect(selfReviewed.code).toBeNull();
    expect(selfReviewed.next).toMatchObject({ status: Status.ApprovedSelf });
    expect(checkSelfReviewEligibility(solo, [{ ...mine, status: Status.ApprovedSelf }])).toEqual(
      [],
    );
  });

  it("候选集为空时全部走 T17，全项目没有 approved_self（05 §4 T21 边界）", () => {
    const first = makeMr({ project: solo, id: "mr-1", authorId: "u-author", createdAt: NOW });
    const second = makeMr({ project: solo, id: "mr-2", authorId: "u-author", createdAt: LATER });
    const openMrs = [first, second];

    const decisions = openMrs.map((mr) =>
      evaluateTransition(
        "T21",
        makeTransitionInput({ project: solo, mr, actor: actorOf("u-solo"), openMrs }),
      ),
    );

    for (const decision of decisions) {
      expect(decision.allowed).toBe(true);
      expect(decision.next).toMatchObject({ status: Status.Closed, closeReason: "system_closed" });
    }
    const settled = openMrs.map((mr, index) => ({
      ...mr,
      status: decisions[index]?.next?.status ?? mr.status,
    }));
    expect(checkSelfReviewEligibility(solo, settled)).toEqual([]);
    expect(settled.filter((mr) => mr.status === Status.ApprovedSelf)).toHaveLength(0);
  });

  it("同刻多条候选按 id 字典序取最早", () => {
    const b = makeMr({ project: solo, id: "mr-b", authorId: "u-solo", createdAt: NOW });
    const a = makeMr({ project: solo, id: "mr-a", authorId: "u-solo", createdAt: NOW });
    const openMrs = [b, a];

    const decision = evaluateTransition(
      "T21",
      makeTransitionInput({ project: solo, mr: a, actor: actorOf("u-solo"), openMrs }),
    );
    expect(decision.next).toMatchObject({ status: Status.ApprovedSelf });
    expect(pickSingleMemberSurvivor(solo, openMrs)?.id).toBe("mr-a");
  });

  it("只有一条未结 MR 时不属于 T21", () => {
    const only = makeMr({ project: solo, authorId: "u-solo" });
    const decision = evaluateTransition(
      "T21",
      makeTransitionInput({ project: solo, mr: only, actor: actorOf("u-solo"), openMrs: [only] }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });

  it("非单人项目不属于 T21", () => {
    const project = makeProject();
    const first = makeMr({ project, id: "mr-1", createdAt: NOW });
    const second = makeMr({ project, id: "mr-2", createdAt: LATER });
    const decision = evaluateTransition(
      "T21",
      makeTransitionInput({
        project,
        mr: first,
        actor: actorOf("u-owner"),
        openMrs: [first, second],
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });
});
