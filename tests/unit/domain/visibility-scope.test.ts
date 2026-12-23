import { describe, expect, it } from "vitest";

import {
  Role,
  actorOf,
  branchVisibilityScope,
  commentVisibilityScope,
  conflictPanelScope,
  memberListScope,
  membershipVisibility,
  mrVisibilityScope,
  myProjectsView,
  notificationInboxScope,
  receivedInvitationScope,
  roleAssignmentScope,
  roundVisibilityScope,
  sentInvitationScope,
  threadVisibilityScope,
} from "@server/domain";
import type { MembershipRelationState, MembershipViewer } from "@server/domain";

import {
  authorActor,
  makeInReviewMr,
  makeMember,
  makeProject,
  makeSingleMemberProject,
  outsiderActor,
  ownerActor,
  reviewerActor,
} from "../../factories";

const project = makeProject();
const mr = makeInReviewMr({ project });

describe("02 §10 可见集合下推谓词（禁止先查再内存过滤）", () => {
  it("主编拿到全量作用域", () => {
    expect(mrVisibilityScope(project, ownerActor())).toEqual({ kind: "all" });
    expect(branchVisibilityScope(project, ownerActor())).toEqual({ kind: "all" });
  });

  it("作者拿到「发起 + 协作」关系", () => {
    expect(mrVisibilityScope(project, authorActor())).toEqual({
      kind: "relations",
      userId: "u-author",
      relations: ["author", "collaborator"],
    });
    expect(branchVisibilityScope(project, authorActor())).toEqual({
      kind: "relations",
      userId: "u-author",
      relations: ["owner", "collaborator"],
    });
  });

  it("审稿人只拿到「被指派」关系", () => {
    expect(mrVisibilityScope(project, reviewerActor())).toEqual({
      kind: "relations",
      userId: "u-reviewer",
      relations: ["assignee"],
    });
    expect(branchVisibilityScope(project, reviewerActor())).toEqual({
      kind: "relations",
      userId: "u-reviewer",
      relations: ["assignee"],
    });
  });

  it("未登录与已登录非成员得到空集", () => {
    expect(mrVisibilityScope(project, actorOf(null))).toEqual({ kind: "none" });
    expect(mrVisibilityScope(project, outsiderActor())).toEqual({ kind: "none" });
    expect(branchVisibilityScope(project, outsiderActor())).toEqual({ kind: "none" });
  });

  it("评论 / 轮次 / 讨论串跟随 MR 作用域", () => {
    expect(commentVisibilityScope(project, authorActor())).toEqual(
      mrVisibilityScope(project, authorActor()),
    );
    expect(roundVisibilityScope(project, reviewerActor())).toEqual(
      mrVisibilityScope(project, reviewerActor()),
    );
    expect(threadVisibilityScope(project, ownerActor())).toEqual(
      mrVisibilityScope(project, ownerActor()),
    );
  });

  it("单人项目唯一成员拿到全量作用域", () => {
    const solo = makeSingleMemberProject({ userId: "u-solo" });
    expect(mrVisibilityScope(solo, actorOf("u-solo"))).toEqual({ kind: "all" });
  });

  it("冲突面板：主编全量、发起人受限、审稿人不可见", () => {
    expect(conflictPanelScope(project, ownerActor())).toEqual({ kind: "all" });
    expect(conflictPanelScope(project, authorActor())).toEqual({
      kind: "authored",
      userId: "u-author",
    });
    expect(conflictPanelScope(project, reviewerActor())).toEqual({ kind: "none" });
    expect(conflictPanelScope(project, outsiderActor())).toEqual({ kind: "none" });
  });

  it("项目角色归属：主编全部、发起人见审稿人 + 主编、审稿人见主编 + 发起人 + 自己", () => {
    expect(roleAssignmentScope(project, mr, ownerActor())).toEqual({ kind: "all" });
    expect(roleAssignmentScope(project, mr, authorActor())).toEqual({
      kind: "user_set",
      userIds: ["u-owner", "u-reviewer"],
    });
    expect(roleAssignmentScope(project, mr, reviewerActor())).toEqual({
      kind: "user_set",
      userIds: ["u-author", "u-owner", "u-reviewer"],
    });
    expect(roleAssignmentScope(project, mr, outsiderActor())).toEqual({ kind: "none" });
  });

  it("成员列表与发出的邀请仅主编可下推", () => {
    expect(memberListScope(project, ownerActor())).toEqual({ kind: "all" });
    expect(memberListScope(project, authorActor())).toEqual({ kind: "none" });
    expect(sentInvitationScope(project, ownerActor())).toEqual({ kind: "all" });
    expect(sentInvitationScope(project, reviewerActor())).toEqual({ kind: "none" });
  });
});

describe("01 §5.1 跨项目三视图", () => {
  const archived = makeProject({
    archived: true,
    members: [makeMember({ userId: "u-owner", roles: [Role.Owner] })],
  });
  const joined = makeProject({
    members: [makeMember({ userId: "u-owner", roles: [Role.Owner] })],
  });

  it("我的项目：未登录无此视图", () => {
    expect(myProjectsView([joined, archived], actorOf(null))).toEqual([]);
  });

  it("我的项目：只列自己参与的项目，归档条目只读并带角色", () => {
    const entries = myProjectsView([joined, archived], actorOf("u-owner"));
    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.readOnly)).toEqual([false, true]);
    // 单人项目按 OWNER + AUTHOR 求值（01 §3 单人特例）。
    expect(entries[0]?.roles).toEqual([Role.Owner, Role.Author]);
    expect(myProjectsView([joined, archived], outsiderActor())).toEqual([]);
  });

  it("收到的邀请与站内通知以登录用户为界", () => {
    expect(receivedInvitationScope(actorOf(null))).toEqual({ kind: "none" });
    expect(receivedInvitationScope(actorOf("u-author"))).toEqual({
      kind: "user",
      userId: "u-author",
    });
    expect(notificationInboxScope(actorOf("u-author"))).toEqual({
      kind: "user",
      userId: "u-author",
    });
  });
});

describe("01 §5.2 成员关系状态矩阵", () => {
  const states: readonly MembershipRelationState[] = [
    "active",
    "pending_invitation",
    "removed",
    "invitation_settled",
  ];
  const viewers: readonly MembershipViewer[] = ["self", "owner", "member", "outsider"];

  const EXPECTED: Readonly<Record<MembershipRelationState, readonly string[]>> = {
    active: ["by_role", "member_listed", "hidden", "hidden"],
    pending_invitation: ["invitation_only", "invitation_listed", "hidden", "hidden"],
    removed: ["gone", "hidden", "hidden", "hidden"],
    invitation_settled: ["invite_link_invalid", "state_queryable", "hidden", "hidden"],
  };

  for (const state of states) {
    for (const [index, viewer] of viewers.entries()) {
      it(`${state} × ${viewer} → ${EXPECTED[state][index]}`, () => {
        expect(membershipVisibility(state, viewer)).toBe(EXPECTED[state][index]);
      });
    }
  }

  it("被移除者重新加入后历史项目类通知不恢复由通知层负责（见 notifications 用例）", () => {
    // 关系状态本身只描述当前关系；历史通知的隐藏规则在 notifications.ts。
    expect(membershipVisibility("removed", "self")).toBe("gone");
  });
});
