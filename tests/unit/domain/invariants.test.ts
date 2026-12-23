import { describe, expect, it } from "vitest";

import {
  Role,
  Status,
  checkAssigneeDistinct,
  checkAssigneePresence,
  checkDisplacedVisibility,
  checkInvariants,
  checkSelfReviewEligibility,
  terminalOutboundViolations,
} from "@server/domain";

import {
  makeInReviewMr,
  makeMember,
  makeMr,
  makeProject,
  makeSingleMemberProject,
  makeTransitionInput,
  ownerActor,
} from "../../factories";
const project = makeProject();

describe("不变量 1：待我审必须有且仅有一名有效被指派审稿人", () => {
  it("正例：assignee 是有效成员时无违规", () => {
    expect(checkAssigneePresence(project, [makeInReviewMr({ project })])).toEqual([]);
  });

  it("反例：assignee 为空", () => {
    const violations = checkAssigneePresence(project, [
      makeInReviewMr({ project, assigneeId: null }),
    ]);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ invariant: 1 });
    expect(violations[0]?.detail).toContain("assignee_id 为空");
  });

  it("反例：assignee 已不是有效成员", () => {
    const violations = checkAssigneePresence(project, [
      makeInReviewMr({ project, assigneeId: "u-removed" }),
    ]);
    expect(violations[0]).toMatchObject({ invariant: 1 });
    expect(violations[0]?.detail).toContain("不是有效成员");
  });
});

describe("不变量 2：approved_self 当且仅当单人项目且发起人为唯一成员，且至多一条", () => {
  it("正例：单人项目发起人为唯一成员", () => {
    const solo = makeSingleMemberProject({ userId: "u-solo" });
    const mrs = [
      makeMr({ project: solo, authorId: "u-solo", status: Status.ApprovedSelf }),
      makeMr({
        project: solo,
        authorId: "u-solo",
        status: Status.Closed,
        closeReason: "owner_closed",
      }),
    ];
    expect(checkSelfReviewEligibility(solo, mrs)).toEqual([]);
  });

  it("反例：多人项目出现 approved_self", () => {
    const violations = checkSelfReviewEligibility(project, [
      makeMr({ project, authorId: "u-owner", status: Status.ApprovedSelf }),
    ]);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ invariant: 2 });
    expect(violations[0]?.detail).toContain("不满足自审资格");
  });

  it("反例：单人项目发起人未进入 approved_self", () => {
    const solo = makeSingleMemberProject({ userId: "u-solo" });
    const violations = checkSelfReviewEligibility(solo, [
      makeMr({ project: solo, authorId: "u-solo", status: Status.PendingAssignment }),
    ]);
    expect(violations[0]).toMatchObject({ invariant: 2 });
  });

  it("反例：同一时刻两条 approved_self", () => {
    const solo = makeSingleMemberProject({ userId: "u-solo" });
    const violations = checkSelfReviewEligibility(solo, [
      makeMr({ project: solo, authorId: "u-solo", status: Status.ApprovedSelf }),
      makeMr({
        project: solo,
        id: "mr-second",
        authorId: "u-solo",
        status: Status.ApprovedSelf,
      }),
    ]);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.detail).toContain("2 条 approved_self");
  });

  it("终态 MR 不受约束", () => {
    const merged = makeMr({
      project,
      authorId: "u-author",
      status: Status.Merged,
    });
    expect(checkSelfReviewEligibility(project, [merged])).toEqual([]);
  });
});

describe("不变量 3：merged 与 closed 无出边", () => {
  it("正例：终态穷举所有 MR 级转移均不允许", () => {
    for (const status of [Status.Merged, Status.Closed]) {
      const input = makeTransitionInput({
        project,
        mr: makeMr({ project, status, assigneeId: "u-reviewer" }),
        actor: ownerActor(),
        params: { assigneeCandidateId: "u-reviewer", expectedMainRevisionToken: "main-token-1" },
        conflict: {
          baseToken: "main-token-1",
          mainToken: "main-token-2",
          mainChangedParagraphIds: ["p-1"],
          branchChangedParagraphIds: ["p-1"],
        },
      });
      expect(terminalOutboundViolations(input)).toEqual([]);
    }
  });

  it("反例：非终态存在合法出边，说明检查器能失败", () => {
    const input = makeTransitionInput({
      project,
      mr: makeMr({ project }),
      actor: ownerActor(),
      params: { assigneeCandidateId: "u-reviewer" },
    });
    expect(terminalOutboundViolations(input)).toContain("T3");
  });
});

describe("不变量 4：assignee ≠ 发起人且不属于 collaborator_ids", () => {
  it("正例", () => {
    expect(
      checkAssigneeDistinct([makeInReviewMr({ project, collaboratorIds: ["u-author-2"] })]),
    ).toEqual([]);
  });

  it("反例：assignee 与发起人相同", () => {
    const violations = checkAssigneeDistinct([
      makeInReviewMr({ project, authorId: "u-reviewer", assigneeId: "u-reviewer" }),
    ]);
    expect(violations[0]).toMatchObject({ invariant: 4 });
    expect(violations[0]?.detail).toContain("相同");
  });

  it("反例：assignee 出现在 collaborator_ids", () => {
    const violations = checkAssigneeDistinct([
      makeInReviewMr({ project, collaboratorIds: ["u-reviewer"] }),
    ]);
    expect(violations[0]).toMatchObject({ invariant: 4 });
    expect(violations[0]?.detail).toContain("collaborator_ids");
  });
});

describe("不变量 5：解派 / 移出后立即 404，例外身份保留可见性", () => {
  it("已解派审稿人与已移出协作者不可见，且无违规", () => {
    const withSecondAuthor = makeProject({
      members: [
        makeMember({ userId: "u-owner", roles: [Role.Owner] }),
        makeMember({ userId: "u-reviewer", roles: [Role.Reviewer] }),
        makeMember({ userId: "u-author-2", roles: [Role.Author] }),
      ],
    });
    const mr = makeInReviewMr({ project: withSecondAuthor, collaboratorIds: [] });
    expect(checkDisplacedVisibility(withSecondAuthor, mr, ["u-reviewer", "u-author-2"])).toEqual(
      [],
    );
  });

  it("同时仍是发起人、assignee 或主编的例外身份保留可见性", () => {
    const mr = makeInReviewMr({ project, authorId: "u-author" });
    expect(checkDisplacedVisibility(project, mr, ["u-author", "u-reviewer", "u-owner"])).toEqual(
      [],
    );
  });
});

describe("不变量聚合入口", () => {
  it("健康快照无违规", () => {
    const mrs = [
      makeInReviewMr({ project }),
      makeMr({ project, status: Status.PendingAssignment }),
    ];
    expect(checkInvariants(project, mrs)).toEqual([]);
  });

  it("assignee 与发起人相同时报出不变量 4", () => {
    const mrs = [makeInReviewMr({ project, authorId: "u-reviewer", assigneeId: "u-reviewer" })];
    expect(checkInvariants(project, mrs).map((violation) => violation.invariant)).toEqual([4]);
  });

  it("待我审缺 assignee 时报出不变量 1", () => {
    const mrs = [makeInReviewMr({ project, assigneeId: null })];
    expect(checkInvariants(project, mrs).map((violation) => violation.invariant)).toEqual([1]);
  });
});
