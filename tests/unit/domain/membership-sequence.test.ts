import { describe, expect, it } from "vitest";

import { Event, Role, Status, actorOf, executeMembershipChange } from "@server/domain";
import type { MembershipSequence } from "@server/domain";

import {
  LATER,
  NOW,
  makeBranch,
  makeMain,
  makeMember,
  makeMr,
  makeProject,
  makeSingleMemberProject,
  ownerActor,
} from "../../factories";

describe("02 §4 成员变化的执行顺序", () => {
  const before = makeProject({
    members: [
      makeMember({ userId: "u-solo", roles: [Role.Owner] }),
      makeMember({ userId: "u-reviewer", roles: [Role.Reviewer] }),
    ],
  });
  const after = makeSingleMemberProject({ userId: "u-solo" });
  const mr = makeMr({
    project: after,
    authorId: "u-solo",
    assigneeId: "u-reviewer",
    status: Status.InReviewAwaitingReviewer,
  });

  const run = (input: Parameters<typeof executeMembershipChange>[0]): MembershipSequence =>
    executeMembershipChange(input);

  it("审稿人被移除且成员降为 1：先 T18 再 T19，结果 approved_self 而不是待指派", () => {
    const sequence = run({
      before,
      project: after,
      actor: actorOf("u-solo"),
      now: NOW,
      main: makeMain(),
      change: { kind: "member_removed", userId: "u-reviewer" },
      mrs: [mr],
    });

    expect(sequence.steps.map((step) => step.stage)).toEqual([
      "close_or_unassign",
      "self_review_recompute",
      "outbox",
    ]);
    expect(sequence.steps[0]?.decisions.map((decision) => decision.transition)).toEqual(["T18"]);
    expect(sequence.steps[1]?.decisions.map((decision) => decision.transition)).toEqual(["T19"]);
    expect(sequence.steps[1]?.decisions[0]?.next).toMatchObject({ status: Status.ApprovedSelf });
    expect(sequence.steps[2]?.decisions).toEqual([]);
  });

  it("成员移除的主编通知只投递一条聚合，当事人收一条账号级", () => {
    const sequence = run({
      before,
      project: after,
      actor: actorOf("u-solo"),
      now: NOW,
      main: makeMain(),
      change: { kind: "member_removed", userId: "u-reviewer" },
      mrs: [mr],
    });

    const memberRemoved = sequence.notifications.filter(
      (plan) => plan.eventType === Event.MemberRemoved,
    );
    expect(memberRemoved).toEqual([
      {
        eventType: Event.MemberRemoved,
        audience: "project",
        recipientIds: ["u-solo"],
        permanent: true,
        aggregate: true,
      },
      {
        eventType: Event.MemberRemoved,
        audience: "account",
        recipientIds: ["u-reviewer"],
        permanent: true,
        aggregate: true,
      },
    ]);
  });

  it("移除发起人：其未结 MR 全部 T17 关闭，closed_by_system 合并为一条聚合通知", () => {
    const projectBefore = makeProject({
      members: [
        makeMember({ userId: "u-owner", roles: [Role.Owner] }),
        makeMember({ userId: "u-author", roles: [Role.Author] }),
        makeMember({ userId: "u-reviewer", roles: [Role.Reviewer] }),
      ],
    });
    const projectAfter = makeProject({
      members: [
        makeMember({ userId: "u-owner", roles: [Role.Owner] }),
        makeMember({ userId: "u-reviewer", roles: [Role.Reviewer] }),
      ],
    });
    const first = makeMr({ project: projectAfter, id: "mr-1", authorId: "u-author" });
    const second = makeMr({ project: projectAfter, id: "mr-2", authorId: "u-author" });

    const sequence = run({
      before: projectBefore,
      project: projectAfter,
      actor: ownerActor(),
      now: NOW,
      main: makeMain(),
      change: { kind: "member_removed", userId: "u-author" },
      mrs: [first, second],
    });

    expect(sequence.steps[0]?.decisions).toHaveLength(2);
    expect(sequence.steps[0]?.decisions.every((decision) => decision.transition === "T17")).toBe(
      true,
    );
    expect(sequence.steps[1]?.decisions).toEqual([]);

    const closed = sequence.notifications.filter((plan) => plan.eventType === Event.ClosedBySystem);
    expect(closed).toEqual([
      {
        eventType: Event.ClosedBySystem,
        audience: "project",
        recipientIds: ["u-owner"],
        permanent: true,
        aggregate: true,
      },
    ]);
  });

  it("成员降为 1 且多条未结：最早一条 approved_self，其余 closed", () => {
    const solo = makeSingleMemberProject({ userId: "u-solo" });
    const mrs = [
      makeMr({ project: solo, id: "mr-1", authorId: "u-solo", createdAt: NOW }),
      makeMr({ project: solo, id: "mr-2", authorId: "u-solo", createdAt: LATER }),
    ];

    const sequence = run({
      before: makeProject({
        members: [
          makeMember({ userId: "u-solo", roles: [Role.Owner] }),
          makeMember({ userId: "u-author", roles: [Role.Author] }),
        ],
      }),
      project: solo,
      actor: actorOf("u-solo"),
      now: NOW,
      main: makeMain(),
      change: { kind: "member_removed", userId: "u-author" },
      mrs,
    });

    const recompute = sequence.steps[1]?.decisions ?? [];
    expect(recompute.map((decision) => decision.next?.status)).toEqual([
      Status.ApprovedSelf,
      Status.Closed,
    ]);
  });

  it("成员降为 1 且未结 MR 的发起人都不是唯一成员：全部 closed，不产生 approved_self（05 §4 T21 边界）", () => {
    const solo = makeSingleMemberProject({ userId: "u-solo" });
    const mrs = [
      makeMr({ project: solo, id: "mr-1", authorId: "u-gone", createdAt: NOW }),
      makeMr({ project: solo, id: "mr-2", authorId: "u-gone-2", createdAt: LATER }),
    ];

    const sequence = run({
      before: makeProject({
        members: [
          makeMember({ userId: "u-solo", roles: [Role.Owner] }),
          makeMember({ userId: "u-reviewer", roles: [Role.Reviewer] }),
        ],
      }),
      project: solo,
      actor: actorOf("u-solo"),
      now: NOW,
      main: makeMain(),
      change: { kind: "member_removed", userId: "u-reviewer" },
      mrs,
    });

    const recompute = sequence.steps[1]?.decisions ?? [];
    expect(recompute.map((decision) => decision.transition)).toEqual(["T21", "T21"]);
    expect(recompute.map((decision) => decision.next?.status)).toEqual([
      Status.Closed,
      Status.Closed,
    ]);
    expect(recompute.map((decision) => decision.next?.closeReason)).toEqual([
      "system_closed",
      "system_closed",
    ]);
  });

  it("邀请接受：先跑自审重算 T16a，不产生关闭或解指派", () => {
    const projectAfter = makeProject();
    const approvedSelf = makeMr({
      project: projectAfter,
      authorId: "u-owner",
      status: Status.ApprovedSelf,
    });

    const sequence = run({
      before: makeSingleMemberProject({ userId: "u-owner" }),
      project: projectAfter,
      actor: actorOf("u-owner"),
      now: NOW,
      main: makeMain(),
      change: { kind: "invitation_accepted", userId: "u-author" },
      mrs: [approvedSelf],
    });

    expect(sequence.steps[0]?.decisions).toEqual([]);
    expect(sequence.steps[1]?.decisions[0]?.transition).toBe("T16a");
    expect(sequence.steps[1]?.decisions[0]?.next).toMatchObject({
      status: Status.PendingAssignment,
      roundNumber: 2,
    });
    expect(sequence.notifications.map((plan) => plan.eventType)).toContain(
      Event.InvitationAccepted,
    );
    expect(sequence.effects).toEqual([]);
    expect(sequence.archived).toBe(false);
  });

  it("移除 / 退出只标记该成员拥有的未标记分支", () => {
    const branches = [
      makeBranch({ id: "b-owned", ownerId: "u-reviewer", abandoned: false }),
      makeBranch({ id: "b-other", ownerId: "u-solo", abandoned: false }),
      makeBranch({ id: "b-already", ownerId: "u-reviewer", abandoned: true }),
    ];
    for (const kind of ["member_removed", "member_left"] as const) {
      const sequence = run({
        before,
        project: after,
        actor: actorOf("u-solo"),
        now: NOW,
        main: makeMain(),
        change: { kind, userId: "u-reviewer" },
        mrs: [mr],
        branches,
      });
      expect(sequence.effects).toEqual([{ type: "mark_branch_abandoned", branchId: "b-owned" }]);
      expect(sequence.archived).toBe(false);
    }
  });

  it("成员退出：账号级通知 1 条、未结 MR 走 T17、分支产出 abandoned_mark", () => {
    const projectBefore = makeProject({
      members: [
        makeMember({ userId: "u-owner", roles: [Role.Owner] }),
        makeMember({ userId: "u-author", roles: [Role.Author] }),
        makeMember({ userId: "u-reviewer", roles: [Role.Reviewer] }),
      ],
    });
    const projectAfter = makeProject({
      members: [
        makeMember({ userId: "u-owner", roles: [Role.Owner] }),
        makeMember({ userId: "u-reviewer", roles: [Role.Reviewer] }),
      ],
    });
    const authored = makeMr({
      project: projectAfter,
      id: "mr-left",
      authorId: "u-author",
      status: Status.PendingAssignment,
      branchId: "b-author",
      branchOwnerId: "u-author",
    });
    const sequence = run({
      before: projectBefore,
      project: projectAfter,
      actor: actorOf("u-author"),
      now: NOW,
      main: makeMain(),
      change: { kind: "member_left", userId: "u-author" },
      mrs: [authored],
      branches: [makeBranch({ id: "b-author", ownerId: "u-author", abandoned: false })],
    });

    expect(sequence.steps[0]?.decisions.map((decision) => decision.transition)).toEqual(["T17"]);
    expect(sequence.steps[0]?.decisions[0]?.next).toMatchObject({
      status: Status.Closed,
      closeReason: "system_closed",
    });
    const removedPlans = sequence.notifications.filter(
      (plan) => plan.eventType === Event.MemberRemoved,
    );
    expect(removedPlans).toEqual([
      {
        eventType: Event.MemberRemoved,
        audience: "project",
        recipientIds: ["u-owner"],
        permanent: true,
        aggregate: true,
      },
      {
        eventType: Event.MemberRemoved,
        audience: "account",
        recipientIds: ["u-author"],
        permanent: true,
        aggregate: true,
      },
    ]);
    expect(sequence.effects).toEqual([{ type: "mark_branch_abandoned", branchId: "b-author" }]);
  });

  it("最后一名成员退出：归档并对全部未结 MR 走 T17，仅产生本人账号级通知", () => {
    const beforeSolo = makeSingleMemberProject({ userId: "u-owner" });
    const afterEmpty = makeProject({ members: [] });
    const authoredByOther = makeMr({
      project: afterEmpty,
      id: "mr-other",
      authorId: "u-gone",
      status: Status.PendingAssignment,
      branchId: "b-owner",
      branchOwnerId: "u-owner",
    });
    const authoredByLeaver = makeMr({
      project: afterEmpty,
      id: "mr-leaver",
      authorId: "u-owner",
      assigneeId: "u-reviewer",
      status: Status.InReviewAwaitingReviewer,
      branchId: "b-owner",
      branchOwnerId: "u-owner",
    });
    const sequence = run({
      before: beforeSolo,
      project: afterEmpty,
      actor: actorOf("u-owner"),
      now: NOW,
      main: makeMain(),
      change: { kind: "member_left", userId: "u-owner" },
      mrs: [authoredByOther, authoredByLeaver],
      branches: [makeBranch({ id: "b-owner", ownerId: "u-owner", abandoned: false })],
    });

    expect(sequence.archived).toBe(true);
    expect(sequence.steps[0]?.decisions.map((decision) => decision.transition)).toEqual([
      "T17",
      "T17",
    ]);
    expect(sequence.steps[0]?.decisions.map((decision) => decision.next?.status)).toEqual([
      Status.Closed,
      Status.Closed,
    ]);
    expect(sequence.steps[0]?.decisions.map((decision) => decision.next?.closeReason)).toEqual([
      "system_closed",
      "system_closed",
    ]);
    expect(sequence.steps[1]?.decisions).toEqual([]);
    expect(sequence.notifications).toEqual([
      {
        eventType: Event.MemberRemoved,
        audience: "account",
        recipientIds: ["u-owner"],
        permanent: true,
        aggregate: true,
      },
    ]);
    expect(sequence.effects).toEqual([{ type: "mark_branch_abandoned", branchId: "b-owner" }]);
  });
});
