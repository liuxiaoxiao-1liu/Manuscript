import { describe, expect, it } from "vitest";

import {
  ErrorCodes,
  Event,
  Role,
  Status,
  actorOf,
  evaluateTransition,
  planPreviousOwnerUnassignments,
} from "@server/domain";

import {
  NOW,
  makeApprovedMr,
  makeInReviewMr,
  makeMain,
  makeMember,
  makeMr,
  makeProject,
  makeSingleMemberProject,
  makeTransitionInput,
  ownerActor,
  reviewerActor,
} from "../../factories";

describe("T16a 自审资格重算（成员增至 2）", () => {
  const project = makeProject();
  const approvedSelf = makeMr({
    project,
    authorId: "u-owner",
    status: Status.ApprovedSelf,
    approvedBaseToken: "main-token-1",
  });

  it("合法路径：回到待指派、轮次 +1、记录自审历史、清锚点", () => {
    const decision = evaluateTransition(
      "T16a",
      makeTransitionInput({ project, mr: approvedSelf, actor: ownerActor() }),
    );
    expect(decision.next).toMatchObject({
      status: Status.PendingAssignment,
      roundNumber: 2,
      wasSelfReview: true,
      approvedBaseToken: null,
    });
    expect(decision.effects).toEqual([
      { type: "void_rounds", roundNumbers: [1], voidedByEvent: "T16a" },
      { type: "create_round", roundNumber: 2 },
    ]);
  });

  it("通知主编，但排除操作者本人（02 §3 T16a）", () => {
    const decision = evaluateTransition(
      "T16a",
      makeTransitionInput({ project, mr: approvedSelf, actor: actorOf("u-inviter") }),
    );
    expect(decision.notifications).toEqual([
      {
        eventType: Event.MrCreated,
        audience: "project",
        recipientIds: ["u-owner"],
        permanent: false,
        aggregate: false,
      },
    ]);
    const selfTriggered = evaluateTransition(
      "T16a",
      makeTransitionInput({ project, mr: approvedSelf, actor: ownerActor() }),
    );
    expect(selfTriggered.notifications).toEqual([]);
  });

  it("成员数仍为 1 时返回 invalid_transition", () => {
    const solo = makeSingleMemberProject({ userId: "u-owner" });
    const decision = evaluateTransition(
      "T16a",
      makeTransitionInput({
        project: solo,
        mr: { ...approvedSelf, authorId: "u-owner" },
        actor: actorOf("u-owner"),
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });

  it("非自审态返回 invalid_transition", () => {
    const decision = evaluateTransition(
      "T16a",
      makeTransitionInput({ project, mr: makeInReviewMr({ project }), actor: ownerActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });
});

describe("T17 系统关闭 / T18 解指派", () => {
  it("T17：closed + system_closed，主编收一条聚合通知", () => {
    const project = makeProject();
    const decision = evaluateTransition(
      "T17",
      makeTransitionInput({ project, mr: makeInReviewMr({ project }), actor: ownerActor() }),
    );
    expect(decision.next).toMatchObject({
      status: Status.Closed,
      closeReason: "system_closed",
    });
    expect(decision.notifications).toEqual([
      {
        eventType: Event.ClosedBySystem,
        audience: "project",
        recipientIds: ["u-owner"],
        permanent: true,
        aggregate: true,
      },
    ]);
  });

  it("T17 对终态返回 invalid_transition（不变量 3）", () => {
    const project = makeProject();
    const decision = evaluateTransition(
      "T17",
      makeTransitionInput({
        project,
        mr: makeMr({ project, status: Status.Merged }),
        actor: ownerActor(),
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });

  it("T18（审稿中）：回到待指派、轮次不变、清锚点与 assignee", () => {
    const project = makeProject();
    const decision = evaluateTransition(
      "T18",
      makeTransitionInput({ project, mr: makeInReviewMr({ project }), actor: ownerActor() }),
    );
    expect(decision.next).toMatchObject({
      status: Status.PendingAssignment,
      assigneeId: null,
      roundNumber: 1,
      approvedBaseToken: null,
    });
    expect(decision.effects).toContainEqual({
      type: "invalidate_notifications",
      eventTypes: [
        Event.ReviewerAssigned,
        Event.Resubmitted,
        Event.Approved,
        Event.ConflictDetected,
      ],
    });
    expect(decision.notifications[0]?.recipientIds).toEqual(["u-owner"]);
  });

  it("T18（已通过态）：轮次 +1 并作废 T18", () => {
    const project = makeProject();
    const decision = evaluateTransition(
      "T18",
      makeTransitionInput({
        project,
        mr: makeMr({
          project,
          status: Status.ApprovedPendingMerge,
          assigneeId: "u-reviewer",
          roundNumber: 2,
          approvedBaseToken: "main-token-1",
        }),
        actor: ownerActor(),
      }),
    );
    expect(decision.next).toMatchObject({
      status: Status.PendingAssignment,
      assigneeId: null,
      roundNumber: 3,
      approvedBaseToken: null,
    });
    expect(decision.effects).toContainEqual({
      type: "void_rounds",
      roundNumbers: [2],
      voidedByEvent: "T18",
    });
  });

  it("T18 无 assignee 时返回 invalid_transition", () => {
    const project = makeProject();
    const decision = evaluateTransition(
      "T18",
      makeTransitionInput({ project, mr: makeMr({ project }), actor: ownerActor() }),
    );
    expect(decision).toMatchObject({ allowed: false, code: ErrorCodes.InvalidTransition });
  });
});

describe("T20 主编交接", () => {
  const project = makeProject();
  const mr = makeInReviewMr({ project });

  const transfer = (targetUserId: string | undefined, actor = ownerActor()) =>
    evaluateTransition(
      "T20",
      makeTransitionInput({
        project,
        mr,
        actor,
        params: targetUserId === undefined ? {} : { transferTargetId: targetUserId },
      }),
    );

  it("合法路径：OWNER 原子转移、移除新主编的协作者身份、状态不变", () => {
    const decision = transfer("u-author");
    expect(decision.allowed).toBe(true);
    expect(decision.next).toMatchObject({ status: mr.status, roundNumber: mr.roundNumber });
    expect(decision.effects).toEqual([
      { type: "transfer_ownership", fromUserId: "u-owner", toUserId: "u-author" },
      { type: "remove_collaborator", userId: "u-author" },
    ]);
    expect(decision.notifications[0]?.eventType).toBe(Event.OwnershipTransferred);
    expect(decision.notifications[0]?.permanent).toBe(true);
    expect(decision.notifications[0]?.recipientIds).toEqual(["u-author", "u-owner", "u-reviewer"]);
  });

  it("自交接返回 transfer_target_invalid", () => {
    expect(transfer("u-owner")).toMatchObject({
      allowed: false,
      code: ErrorCodes.TransferTargetInvalid,
    });
  });

  it("交接给非成员返回 transfer_target_invalid", () => {
    expect(transfer("u-outsider")).toMatchObject({
      allowed: false,
      code: ErrorCodes.TransferTargetInvalid,
    });
  });

  it("缺候选返回 transfer_target_invalid", () => {
    expect(transfer(undefined)).toMatchObject({
      allowed: false,
      code: ErrorCodes.TransferTargetInvalid,
    });
  });

  it("非主编交接返回 forbidden", () => {
    expect(transfer("u-author", reviewerActor())).toMatchObject({
      allowed: false,
      code: ErrorCodes.Forbidden,
    });
  });
});

describe("T20 交接后的旧主编审稿指派处置", () => {
  const projectAfter = makeProject({
    members: [
      makeMember({ userId: "u-author", roles: [Role.Owner, Role.Author] }),
      makeMember({ userId: "u-reviewer", roles: [Role.Reviewer] }),
    ],
  });
  const inReview = makeInReviewMr({
    id: "mr-assigned-review",
    project: projectAfter,
    authorId: "u-author",
    assigneeId: "u-owner",
  });
  const approved = makeApprovedMr({
    id: "mr-assigned-approved",
    project: projectAfter,
    authorId: "u-author",
    assigneeId: "u-owner",
    roundNumber: 2,
  });
  const authoredByPreviousOwner = makeMr({
    id: "mr-authored-open",
    project: projectAfter,
    authorId: "u-owner",
    status: Status.InReviewAwaitingReviewer,
    assigneeId: "u-reviewer",
  });
  const pendingByPreviousOwner = makeMr({
    id: "mr-authored-pending",
    project: projectAfter,
    authorId: "u-owner",
    status: Status.PendingAssignment,
  });

  it("旧主编是被指派审稿人的未结 MR 按 T18 退回待指派，旧主编发起的 MR 不被关闭", () => {
    const planned = planPreviousOwnerUnassignments({
      project: projectAfter,
      actor: ownerActor(),
      now: NOW,
      main: makeMain(),
      mrs: [inReview, approved, authoredByPreviousOwner, pendingByPreviousOwner],
    });

    expect(planned.map((item) => item.mr.id)).toEqual([
      "mr-assigned-review",
      "mr-assigned-approved",
    ]);
    expect(planned.every((item) => item.decision.transition === "T18")).toBe(true);
    expect(planned.map((item) => item.mr.authorId)).not.toContain("u-owner");

    const reviewDecision = planned[0]?.decision;
    expect(reviewDecision?.next).toMatchObject({
      status: Status.PendingAssignment,
      assigneeId: null,
      roundNumber: 1,
      approvedBaseToken: null,
    });
    expect(reviewDecision?.notifications[0]?.eventType).toBe(Event.AssignmentRejected);
    expect(reviewDecision?.notifications[0]?.recipientIds).toEqual(["u-author"]);

    const approvedDecision = planned[1]?.decision;
    expect(approvedDecision?.next).toMatchObject({
      status: Status.PendingAssignment,
      assigneeId: null,
      roundNumber: 3,
      approvedBaseToken: null,
    });
    expect(approvedDecision?.effects).toContainEqual({
      type: "void_rounds",
      roundNumbers: [2],
      voidedByEvent: "T18",
    });
    expect(approvedDecision?.effects).toContainEqual({ type: "create_round", roundNumber: 3 });
    expect(approvedDecision?.notifications[0]?.eventType).toBe(Event.AssignmentRejected);
    expect(approvedDecision?.notifications[0]?.recipientIds).toEqual(["u-author"]);
  });

  it("旧主编仍保留其他角色时同样收回其审稿指派", () => {
    const stillMember = makeProject({
      members: [
        makeMember({ userId: "u-owner", roles: [Role.Author] }),
        makeMember({ userId: "u-author", roles: [Role.Owner, Role.Author] }),
        makeMember({ userId: "u-reviewer", roles: [Role.Reviewer] }),
      ],
    });
    const mr = makeInReviewMr({
      id: "mr-still-member",
      project: stillMember,
      authorId: "u-author",
      assigneeId: "u-owner",
    });
    const planned = planPreviousOwnerUnassignments({
      project: stillMember,
      actor: ownerActor(),
      now: NOW,
      main: makeMain(),
      mrs: [mr],
    });
    expect(planned).toHaveLength(1);
    expect(planned[0]?.decision.next).toMatchObject({
      status: Status.PendingAssignment,
      assigneeId: null,
    });
  });
});
