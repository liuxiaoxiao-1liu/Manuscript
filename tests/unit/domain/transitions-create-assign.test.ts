import { describe, expect, it } from "vitest";

import {
  ErrorCodes,
  Event,
  Role,
  Status,
  actorOf,
  evaluateTransition,
  isSelfReview,
} from "@server/domain";

import {
  authorActor,
  makeApprovedMr,
  makeInReviewMr,
  makeMember,
  makeMr,
  makeProject,
  makeSingleMemberProject,
  makeTransitionInput,
  outsiderActor,
  ownerActor,
  reviewerActor,
} from "../../factories";

const projectWithSecondAuthor = makeProject({
  members: [
    makeMember({ userId: "u-owner", roles: [Role.Owner] }),
    makeMember({ userId: "u-author", roles: [Role.Author] }),
    makeMember({ userId: "u-reviewer", roles: [Role.Reviewer] }),
    makeMember({ userId: "u-author-2", roles: [Role.Author] }),
  ],
});

describe("T1 创建合并请求（多人项目）", () => {
  const project = makeProject();

  it("合法路径：进入 pending_assignment、轮次 1、通知主编", () => {
    const decision = evaluateTransition(
      "T1",
      makeTransitionInput({ project, actor: authorActor() }),
    );
    expect(decision.allowed).toBe(true);
    expect(decision.code).toBeNull();
    expect(decision.next).toMatchObject({
      status: Status.PendingAssignment,
      roundNumber: 1,
      assigneeId: null,
      approvedBaseToken: null,
      closeReason: null,
    });
    expect(decision.effects).toEqual([
      { type: "insert_mr", status: Status.PendingAssignment, roundNumber: 1 },
    ]);
    expect(decision.notifications).toEqual([
      {
        eventType: Event.MrCreated,
        audience: "project",
        recipientIds: ["u-owner"],
        permanent: false,
        aggregate: false,
      },
    ]);
  });

  it("非成员创建返回 forbidden", () => {
    const decision = evaluateTransition(
      "T1",
      makeTransitionInput({ project, actor: outsiderActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.Forbidden, next: null });
  });

  it("归档项目返回 project_archived", () => {
    const decision = evaluateTransition(
      "T1",
      makeTransitionInput({ project: makeProject({ archived: true }), actor: authorActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.ProjectArchived });
  });

  it("单人项目已有未结 MR 时返回 active_mr_exists", () => {
    const solo = makeSingleMemberProject({ userId: "u-solo" });
    const decision = evaluateTransition(
      "T1",
      makeTransitionInput({
        project: solo,
        actor: actorOf("u-solo"),
        openMrs: [makeMr({ project: solo, authorId: "u-solo" })],
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.ActiveMrExists });
  });

  it("单人项目无未结 MR 时 T1 不适用（应走 T2），返回 invalid_transition", () => {
    const solo = makeSingleMemberProject({ userId: "u-solo" });
    const decision = evaluateTransition(
      "T1",
      makeTransitionInput({ project: solo, actor: actorOf("u-solo") }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });
});

describe("T2 单人项目创建（自审态）", () => {
  const solo = makeSingleMemberProject({ userId: "u-solo" });

  it("合法路径：approved_self、写入锚点、无通知", () => {
    const decision = evaluateTransition(
      "T2",
      makeTransitionInput({ project: solo, actor: actorOf("u-solo") }),
    );
    expect(decision.allowed).toBe(true);
    expect(decision.next).toMatchObject({
      status: Status.ApprovedSelf,
      roundNumber: 1,
      approvedBaseToken: "main-token-1",
      wasSelfReview: true,
    });
    expect(decision.notifications).toEqual([]);
    expect(isSelfReview(decision.next ?? { status: Status.PendingAssignment })).toBe(true);
  });

  it("已有未结 MR 返回 active_mr_exists（05 §5.3 单人项目第二条）", () => {
    const decision = evaluateTransition(
      "T2",
      makeTransitionInput({
        project: solo,
        actor: actorOf("u-solo"),
        openMrs: [makeMr({ project: solo, authorId: "u-solo", status: Status.ApprovedSelf })],
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.ActiveMrExists });
  });

  it("多人项目调用 T2 返回 invalid_transition", () => {
    const decision = evaluateTransition(
      "T2",
      makeTransitionInput({ project: makeProject(), actor: ownerActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });

  it("非成员返回 forbidden", () => {
    const decision = evaluateTransition(
      "T2",
      makeTransitionInput({ project: solo, actor: outsiderActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.Forbidden });
  });
});

describe("T3 指派审稿人", () => {
  const project = makeProject();
  const mr = makeMr({ project });

  const assign = (candidate: string | undefined, actor = ownerActor(), target = mr) =>
    evaluateTransition(
      "T3",
      makeTransitionInput({
        project,
        mr: target,
        actor,
        params: candidate === undefined ? {} : { assigneeCandidateId: candidate },
      }),
    );

  it("合法路径：in_review_awaiting_reviewer、写入 assignee、通知审稿人", () => {
    const decision = assign("u-reviewer");
    expect(decision.next).toMatchObject({
      status: Status.InReviewAwaitingReviewer,
      assigneeId: "u-reviewer",
    });
    expect(decision.notifications).toEqual([
      {
        eventType: Event.ReviewerAssigned,
        audience: "project",
        recipientIds: ["u-reviewer"],
        permanent: false,
        aggregate: false,
      },
    ]);
  });

  it("指派发起人返回 assignee_invalid（不变量 4）", () => {
    expect(assign("u-author")).toMatchObject({
      allowed: false,
      code: ErrorCodes.AssigneeInvalid,
    });
  });

  it("指派协作者返回 assignee_invalid，且协作者集合不变", () => {
    const withCollaborator = makeMr({ project, collaboratorIds: ["u-author-2"] });
    const decision = assign("u-author-2", ownerActor(), withCollaborator);
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.AssigneeInvalid });
    expect(withCollaborator.collaboratorIds).toEqual(["u-author-2"]);
  });

  it("指派非成员返回 assignee_invalid", () => {
    expect(assign("u-outsider")).toMatchObject({
      allowed: false,
      code: ErrorCodes.AssigneeInvalid,
    });
  });

  it("空缺候选返回 assignee_invalid", () => {
    expect(assign(undefined)).toMatchObject({ allowed: false, code: ErrorCodes.AssigneeInvalid });
  });

  it("非主编指派返回 forbidden", () => {
    expect(assign("u-reviewer", authorActor())).toMatchObject({
      allowed: false,
      code: ErrorCodes.Forbidden,
    });
  });

  it("越状态调用返回 invalid_transition", () => {
    const inReview = makeInReviewMr({ project });
    expect(assign("u-reviewer", ownerActor(), inReview)).toMatchObject({
      allowed: false,
      code: ErrorCodes.InvalidTransition,
    });
  });
});

describe("T4 审稿人拒绝指派", () => {
  const project = makeProject();
  const mr = makeInReviewMr({ project });

  it("合法路径：回到 pending_assignment、清空 assignee、原指派通知失效", () => {
    const decision = evaluateTransition(
      "T4",
      makeTransitionInput({ project, mr, actor: reviewerActor() }),
    );
    expect(decision.next).toMatchObject({
      status: Status.PendingAssignment,
      assigneeId: null,
      roundNumber: 1,
    });
    expect(decision.effects).toEqual([
      { type: "invalidate_notifications", eventTypes: [Event.ReviewerAssigned] },
    ]);
    expect(decision.notifications).toEqual([
      {
        eventType: Event.AssignmentRejected,
        audience: "project",
        recipientIds: ["u-owner"],
        permanent: false,
        aggregate: false,
      },
    ]);
  });

  it("非被指派者拒绝返回 forbidden", () => {
    const decision = evaluateTransition(
      "T4",
      makeTransitionInput({ project, mr, actor: authorActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.Forbidden });
  });

  it("已解派审稿人调用返回 not_found（不变量 5）", () => {
    const reassigned = makeInReviewMr({ project, assigneeId: "u-other-reviewer" });
    const decision = evaluateTransition(
      "T4",
      makeTransitionInput({ project, mr: reassigned, actor: reviewerActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.NotFound });
  });

  it("越状态调用返回 invalid_transition", () => {
    const approved = makeApprovedMr({ project });
    const decision = evaluateTransition(
      "T4",
      makeTransitionInput({ project, mr: approved, actor: reviewerActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });
});

describe("T5 请求修改", () => {
  const project = makeProject();
  const mr = makeInReviewMr({ project });

  it("合法路径：进入 in_review_awaiting_author 并通知发起人", () => {
    const decision = evaluateTransition(
      "T5",
      makeTransitionInput({ project, mr, actor: reviewerActor() }),
    );
    expect(decision.next).toMatchObject({ status: Status.InReviewAwaitingAuthor });
    expect(decision.notifications[0]?.eventType).toBe(Event.ChangesRequested);
    expect(decision.notifications[0]?.recipientIds).toEqual(["u-author"]);
  });

  it("发起人自行请求修改返回 forbidden", () => {
    const decision = evaluateTransition(
      "T5",
      makeTransitionInput({ project, mr, actor: authorActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.Forbidden });
  });

  it("待指派状态调用返回 invalid_transition（发起人可见时先判状态）", () => {
    const decision = evaluateTransition(
      "T5",
      makeTransitionInput({ project, mr: makeMr({ project }), actor: authorActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });

  it("审稿人看不到未指派的 MR，返回 not_found（01 §5）", () => {
    const decision = evaluateTransition(
      "T5",
      makeTransitionInput({ project, mr: makeMr({ project }), actor: reviewerActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.NotFound });
  });
});

describe("T6 重新提交", () => {
  const project = makeProject();
  const mr = makeMr({
    project,
    status: Status.InReviewAwaitingAuthor,
    assigneeId: "u-reviewer",
  });

  it("合法路径：回到待我审、轮次 +1、新建轮次、通知审稿人", () => {
    const decision = evaluateTransition(
      "T6",
      makeTransitionInput({ project, mr, actor: authorActor() }),
    );
    expect(decision.next).toMatchObject({
      status: Status.InReviewAwaitingReviewer,
      roundNumber: 2,
    });
    expect(decision.effects).toEqual([{ type: "create_round", roundNumber: 2 }]);
    expect(decision.notifications[0]?.eventType).toBe(Event.Resubmitted);
    expect(decision.notifications[0]?.recipientIds).toEqual(["u-reviewer"]);
  });

  it("协作者提交返回 forbidden（05 §4 T6 非法）", () => {
    const withCollaborator = {
      ...mr,
      projectId: projectWithSecondAuthor.projectId,
      collaboratorIds: ["u-author-2"],
    };
    const decision = evaluateTransition(
      "T6",
      makeTransitionInput({
        project: projectWithSecondAuthor,
        mr: withCollaborator,
        actor: actorOf("u-author-2"),
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.Forbidden });
  });

  it("待我审状态调用返回 invalid_transition", () => {
    const decision = evaluateTransition(
      "T6",
      makeTransitionInput({ project, mr: makeInReviewMr({ project }), actor: authorActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });

  it("缺少被指派审稿人属于数据异常，返回 invalid_transition", () => {
    const broken = { ...mr, assigneeId: null };
    const decision = evaluateTransition(
      "T6",
      makeTransitionInput({ project, mr: broken, actor: authorActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });
});
