import { describe, expect, it } from "vitest";

import { ErrorCodes, Event, Role, Status, actorOf, evaluateTransition } from "@server/domain";

import {
  authorActor,
  makeApprovedMr,
  makeInReviewMr,
  makeMember,
  makeMr,
  makeProject,
  makeSingleMemberProject,
  makeTransitionInput,
  ownerActor,
} from "../../factories";

const project = makeProject();
const projectWithSecondAuthor = makeProject({
  members: [
    makeMember({ userId: "u-owner", roles: [Role.Owner] }),
    makeMember({ userId: "u-author", roles: [Role.Author] }),
    makeMember({ userId: "u-reviewer", roles: [Role.Reviewer] }),
    makeMember({ userId: "u-author-2", roles: [Role.Author] }),
  ],
});

const projectWithSecondReviewer = makeProject({
  members: [
    makeMember({ userId: "u-owner", roles: [Role.Owner] }),
    makeMember({ userId: "u-author", roles: [Role.Author] }),
    makeMember({ userId: "u-reviewer", roles: [Role.Reviewer] }),
    makeMember({ userId: "u-reviewer-2", roles: [Role.Reviewer] }),
  ],
});

describe("T10 合并（已通过待合并）", () => {
  const approved = makeApprovedMr({ project });

  it("合法路径：merged、分配版本号、通知发起人 + 审稿人", () => {
    const decision = evaluateTransition(
      "T10",
      makeTransitionInput({
        project,
        mr: approved,
        actor: ownerActor(),
        params: { expectedMainRevisionToken: "main-token-1" },
      }),
    );
    expect(decision.next).toMatchObject({ status: Status.Merged });
    expect(decision.effects).toEqual([{ type: "write_main_revision", versionNo: 2, seq: 2 }]);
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

  it("缺少 expected_main_revision_token 返回 missing_revision", () => {
    const decision = evaluateTransition(
      "T10",
      makeTransitionInput({ project, mr: approved, actor: ownerActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.MissingRevision });
  });

  it("作者调用合并返回 forbidden", () => {
    const decision = evaluateTransition(
      "T10",
      makeTransitionInput({
        project,
        mr: approved,
        actor: authorActor(),
        params: { expectedMainRevisionToken: "main-token-1" },
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.Forbidden });
  });

  it("自审态走 T11，T10 返回 invalid_transition", () => {
    const decision = evaluateTransition(
      "T10",
      makeTransitionInput({
        project,
        mr: makeMr({ project, status: Status.ApprovedSelf }),
        actor: ownerActor(),
        params: { expectedMainRevisionToken: "main-token-1" },
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });
});

describe("T11 合并（自审态）", () => {
  const solo = makeSingleMemberProject({ userId: "u-owner" });
  const selfMr = makeMr({
    project: solo,
    authorId: "u-owner",
    status: Status.ApprovedSelf,
    approvedBaseToken: solo.mainRevisionToken,
  });

  it("合法路径：merged 且不产生通知", () => {
    const decision = evaluateTransition(
      "T11",
      makeTransitionInput({
        project: solo,
        mr: selfMr,
        actor: actorOf("u-owner"),
        params: { expectedMainRevisionToken: solo.mainRevisionToken },
      }),
    );
    expect(decision.next).toMatchObject({ status: Status.Merged });
    expect(decision.notifications).toEqual([]);
  });

  it("自审资格复核失败：409 self_review_no_longer_valid 并给出 T16a 后置状态", () => {
    const decision = evaluateTransition(
      "T11",
      makeTransitionInput({
        project: makeProject(),
        mr: { ...selfMr, projectId: "project-x" },
        actor: ownerActor(),
        params: { expectedMainRevisionToken: "main-token-1" },
      }),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe(ErrorCodes.SelfReviewNoLongerValid);
    expect(decision.next).toMatchObject({
      status: Status.PendingAssignment,
      roundNumber: 2,
      wasSelfReview: true,
      approvedBaseToken: null,
    });
    expect(decision.effects).toContainEqual({
      type: "void_rounds",
      roundNumbers: [1],
      voidedByEvent: "T16a",
    });
  });

  it("缺少 expected_main_revision_token 返回 missing_revision", () => {
    const decision = evaluateTransition(
      "T11",
      makeTransitionInput({ project: solo, mr: selfMr, actor: actorOf("u-owner") }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.MissingRevision });
  });
});

describe("T12 主编关闭 / T13 发起人撤回", () => {
  it("T12：closed + owner_closed，通知发起人 + 审稿人", () => {
    const decision = evaluateTransition(
      "T12",
      makeTransitionInput({ project, mr: makeInReviewMr({ project }), actor: ownerActor() }),
    );
    expect(decision.next).toMatchObject({
      status: Status.Closed,
      closeReason: "owner_closed",
    });
    expect(decision.notifications[0]?.eventType).toBe(Event.ClosedByOwner);
    expect(decision.notifications[0]?.recipientIds).toEqual(["u-author", "u-reviewer"]);
    expect(decision.notifications[0]?.permanent).toBe(true);
  });

  it("T12 越权：作者关闭返回 forbidden", () => {
    const decision = evaluateTransition(
      "T12",
      makeTransitionInput({ project, mr: makeInReviewMr({ project }), actor: authorActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.Forbidden });
  });

  it("T12 对终态操作返回 invalid_transition（不变量 3）", () => {
    const closed = makeMr({ project, status: Status.Closed, closeReason: "owner_closed" });
    const decision = evaluateTransition(
      "T12",
      makeTransitionInput({ project, mr: closed, actor: ownerActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });

  it("T13：待指派可撤回，closed + author_withdrawn", () => {
    const decision = evaluateTransition(
      "T13",
      makeTransitionInput({ project, mr: makeMr({ project }), actor: authorActor() }),
    );
    expect(decision.next).toMatchObject({
      status: Status.Closed,
      closeReason: "author_withdrawn",
    });
    expect(decision.notifications[0]?.eventType).toBe(Event.WithdrawnByAuthor);
    expect(decision.notifications[0]?.recipientIds).toEqual(["u-owner"]);
  });

  it("T13 非法：自审态撤回返回 invalid_transition（05 §4 T13 非法）", () => {
    const soloMr = makeMr({
      project,
      authorId: "u-owner",
      status: Status.ApprovedSelf,
    });
    const decision = evaluateTransition(
      "T13",
      makeTransitionInput({ project, mr: soloMr, actor: actorOf("u-owner") }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });

  it("T13 非法：协作者撤回返回 forbidden（05 §5.2）", () => {
    const withCollaborator = makeMr({
      project: projectWithSecondAuthor,
      collaboratorIds: ["u-author-2"],
    });
    const decision = evaluateTransition(
      "T13",
      makeTransitionInput({
        project: projectWithSecondAuthor,
        mr: withCollaborator,
        actor: actorOf("u-author-2"),
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.Forbidden });
  });

  it("T13 非法：已合并不可撤回", () => {
    const merged = makeMr({ project, status: Status.Merged });
    const decision = evaluateTransition(
      "T13",
      makeTransitionInput({ project, mr: merged, actor: authorActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });
});

describe("T14 撤销指派 / T15 改派", () => {
  it("T14：回到待指派、轮次不变、指派通知失效", () => {
    const decision = evaluateTransition(
      "T14",
      makeTransitionInput({ project, mr: makeInReviewMr({ project }), actor: ownerActor() }),
    );
    expect(decision.next).toMatchObject({
      status: Status.PendingAssignment,
      assigneeId: null,
      roundNumber: 1,
    });
    expect(decision.effects).toEqual([
      { type: "invalidate_notifications", eventTypes: [Event.ReviewerAssigned] },
    ]);
    expect(decision.notifications).toEqual([]);
  });

  it("T14 非法：主编即发起人不得撤销自己的审稿人（02 §3 额外守卫）", () => {
    const own = makeInReviewMr({ project, authorId: "u-owner" });
    const decision = evaluateTransition(
      "T14",
      makeTransitionInput({ project, mr: own, actor: ownerActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.Forbidden });
  });

  it("T14 非法：待指派状态没有可撤销的指派", () => {
    const decision = evaluateTransition(
      "T14",
      makeTransitionInput({ project, mr: makeMr({ project }), actor: ownerActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });

  it("T15：状态与轮次不变、assignee 换人、原审稿人通知失效、通知新审稿人", () => {
    const decision = evaluateTransition(
      "T15",
      makeTransitionInput({
        project: projectWithSecondReviewer,
        mr: makeInReviewMr({ project: projectWithSecondReviewer }),
        actor: ownerActor(),
        params: { assigneeCandidateId: "u-reviewer-2" },
      }),
    );
    expect(decision.next).toMatchObject({
      status: Status.InReviewAwaitingReviewer,
      assigneeId: "u-reviewer-2",
      roundNumber: 1,
    });
    expect(decision.effects).toEqual([
      { type: "invalidate_notifications", eventTypes: [Event.ReviewerAssigned] },
    ]);
    expect(decision.notifications[0]?.eventType).toBe(Event.ReviewerAssigned);
    expect(decision.notifications[0]?.recipientIds).toEqual(["u-reviewer-2"]);
  });

  it("T15 非法：主编即发起人不得改派", () => {
    const own = makeInReviewMr({ project, authorId: "u-owner" });
    const decision = evaluateTransition(
      "T15",
      makeTransitionInput({
        project,
        mr: own,
        actor: ownerActor(),
        params: { assigneeCandidateId: "u-reviewer-2" },
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.Forbidden });
  });

  it("T15 非法：候选为发起人返回 assignee_invalid", () => {
    const decision = evaluateTransition(
      "T15",
      makeTransitionInput({
        project,
        mr: makeInReviewMr({ project }),
        actor: ownerActor(),
        params: { assigneeCandidateId: "u-author" },
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.AssigneeInvalid });
  });
});

describe("T16 主编退回", () => {
  it("合法路径：回到待我审、轮次 +1、通过作废、锚点清空", () => {
    const decision = evaluateTransition(
      "T16",
      makeTransitionInput({
        project,
        mr: makeApprovedMr({ project, roundNumber: 2 }),
        actor: ownerActor(),
      }),
    );
    expect(decision.next).toMatchObject({
      status: Status.InReviewAwaitingReviewer,
      roundNumber: 3,
      approvedBaseToken: null,
      assigneeId: "u-reviewer",
    });
    expect(decision.effects).toEqual([
      { type: "void_rounds", roundNumbers: [2], voidedByEvent: "T16" },
      { type: "create_round", roundNumber: 3 },
      { type: "invalidate_notifications", eventTypes: [Event.Approved] },
    ]);
    expect(decision.notifications[0]?.eventType).toBe(Event.ChangesRequested);
    expect(decision.notifications[0]?.recipientIds).toEqual(["u-author"]);
  });

  it("有冲突的已通过 MR 也可退回", () => {
    const decision = evaluateTransition(
      "T16",
      makeTransitionInput({
        project,
        mr: makeMr({
          project,
          status: Status.ApprovedConflicted,
          assigneeId: "u-reviewer",
        }),
        actor: ownerActor(),
      }),
    );
    expect(decision.allowed).toBe(true);
    expect(decision.next).toMatchObject({ status: Status.InReviewAwaitingReviewer });
  });

  it("非法：审稿中状态调用返回 invalid_transition", () => {
    const decision = evaluateTransition(
      "T16",
      makeTransitionInput({ project, mr: makeInReviewMr({ project }), actor: ownerActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });

  it("非法：缺被指派审稿人时不能退回待我审（不变量 1）", () => {
    const decision = evaluateTransition(
      "T16",
      makeTransitionInput({
        project,
        mr: makeApprovedMr({ project, assigneeId: null }),
        actor: ownerActor(),
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });
});
