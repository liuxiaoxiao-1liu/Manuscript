import { describe, expect, it } from "vitest";

import {
  ErrorCodes,
  Role,
  Status,
  actorOf,
  decideResourceAccess,
  decideWriteAccess,
  evaluateCollaboratorAdd,
  evaluateCollaboratorRemove,
  hasSelfReviewEligibility,
} from "@server/domain";

import {
  makeBranch,
  makeInReviewMr,
  makeMember,
  makeMr,
  makeProject,
  makeSingleMemberProject,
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
const mr = makeInReviewMr({ project });
const branch = makeBranch({ ownerId: "u-author", projectId: project.projectId });
const relatedMrs = [mr];

describe("01 §5 矩阵的归属裁剪", () => {
  const otherBranch = makeBranch({ ownerId: "u-other-author", projectId: project.projectId });

  it("作者 A 读取作者 B 的分支返回 404", () => {
    const decision = decideResourceAccess({
      project,
      actor: actorOf("u-author"),
      resource: "branch_content",
      branch: otherBranch,
    });
    expect(decision).toEqual({ visible: false, code: ErrorCodes.NotFound });
  });

  it("被指派审稿人可读该分支（relatedMrs 命中 assignee）", () => {
    const decision = decideResourceAccess({
      project,
      actor: actorOf("u-reviewer"),
      resource: "branch_content",
      branch: otherBranch,
      relatedMrs,
    });
    expect(decision.visible).toBe(true);
  });

  it("已解派审稿人读取该 MR 立即 404（不变量 5）", () => {
    const reassigned = makeInReviewMr({ project, assigneeId: "u-other-reviewer" });
    const decision = decideResourceAccess({
      project,
      actor: actorOf("u-reviewer"),
      resource: "mr_detail",
      mr: reassigned,
    });
    expect(decision).toEqual({ visible: false, code: ErrorCodes.NotFound });
  });

  it("已解派审稿人若同时是发起人，按发起人关系保留可见性（不变量 5 例外）", () => {
    const decision = decideResourceAccess({
      project,
      actor: actorOf("u-author"),
      resource: "mr_detail",
      mr: makeInReviewMr({ project, authorId: "u-author", assigneeId: "u-other-reviewer" }),
    });
    expect(decision.visible).toBe(true);
  });

  it("已移出协作者读取该 MR 立即 404", () => {
    const withSecondAuthor = makeProject({
      members: [
        makeMember({ userId: "u-owner", roles: [Role.Owner] }),
        makeMember({ userId: "u-author", roles: [Role.Author] }),
        makeMember({ userId: "u-reviewer", roles: [Role.Reviewer] }),
        makeMember({ userId: "u-author-2", roles: [Role.Author] }),
      ],
    });
    const afterRemoval = makeInReviewMr({ project: withSecondAuthor, collaboratorIds: [] });
    const decision = decideResourceAccess({
      project: withSecondAuthor,
      actor: actorOf("u-author-2"),
      resource: "mr_detail",
      mr: afterRemoval,
    });
    expect(decision).toEqual({ visible: false, code: ErrorCodes.NotFound });
  });

  it("协作者读取冲突面板返回 404（05 §5.1）", () => {
    const collaborated = makeInReviewMr({
      project: projectWithSecondAuthor,
      collaboratorIds: ["u-author-2"],
    });
    const decision = decideResourceAccess({
      project: projectWithSecondAuthor,
      actor: actorOf("u-author-2"),
      resource: "conflict_panel",
      mr: collaborated,
    });
    expect(decision).toEqual({ visible: false, code: ErrorCodes.NotFound });
  });

  it("归档项目：公开页可读，其余资源 410 project_archived", () => {
    const archived = makeProject({ archived: true });
    expect(
      decideResourceAccess({
        project: archived,
        actor: actorOf("u-owner"),
        resource: "public_main",
      }).visible,
    ).toBe(true);
    expect(
      decideResourceAccess({ project: archived, actor: actorOf("u-owner"), resource: "mr_detail" }),
    ).toEqual({ visible: false, code: ErrorCodes.ProjectArchived });
  });

  it("归档项目：未登录 / 已登录非成员 / 已移除成员访问 MR 一律 404 not_found", () => {
    const archived = makeProject({ archived: true });
    const archivedMr = makeInReviewMr({ project: archived });
    for (const actor of [actorOf(null), actorOf("u-outsider"), actorOf("u-removed")]) {
      expect(
        decideResourceAccess({ project: archived, actor, resource: "mr_detail", mr: archivedMr }),
      ).toEqual({ visible: false, code: ErrorCodes.NotFound });
    }
  });

  it("归档项目：成员访问非可读资源返回 410 project_archived", () => {
    const archived = makeProject({ archived: true });
    const archivedMr = makeInReviewMr({ project: archived, authorId: "u-author" });
    expect(
      decideResourceAccess({
        project: archived,
        actor: actorOf("u-owner"),
        resource: "mr_detail",
        mr: archivedMr,
      }),
    ).toEqual({ visible: false, code: ErrorCodes.ProjectArchived });
    expect(
      decideResourceAccess({
        project: archived,
        actor: actorOf("u-author"),
        resource: "mr_detail",
        mr: archivedMr,
      }),
    ).toEqual({ visible: false, code: ErrorCodes.ProjectArchived });
  });

  it("单人项目唯一成员按 OWNER + AUTHOR 求值", () => {
    const solo = makeSingleMemberProject({ userId: "u-solo" });
    const soloMr = makeMr({
      project: solo,
      authorId: "u-solo",
      status: Status.ApprovedSelf,
      approvedBaseToken: solo.mainRevisionToken,
    });
    const decision = decideResourceAccess({
      project: solo,
      actor: actorOf("u-solo"),
      resource: "member_list",
      mr: soloMr,
    });
    expect(decision.visible).toBe(true);
    expect(hasSelfReviewEligibility(solo, soloMr)).toBe(true);
  });
});

describe("01 §3 / §5 写能力与 404 / 403 边界", () => {
  it("分支写权限归所有者，主编对他人分支只读（403）", () => {
    expect(
      decideWriteAccess({
        project,
        actor: actorOf("u-owner"),
        action: "edit_branch",
        branch,
        mr,
      }),
    ).toEqual({ allowed: false, code: ErrorCodes.Forbidden });
    expect(
      decideWriteAccess({
        project,
        actor: actorOf("u-author"),
        action: "edit_branch",
        branch,
        mr,
      }),
    ).toEqual({ allowed: true });
  });

  it("作者 B 写作者 A 的分支返回 404", () => {
    expect(
      decideWriteAccess({
        project,
        actor: actorOf("u-author-2"),
        action: "edit_branch",
        branch,
        mr,
      }),
    ).toEqual({ allowed: false, code: ErrorCodes.NotFound });
  });

  it("协作者可写评论但不可切换讨论串状态（05 §5.2）", () => {
    const collaborated = makeInReviewMr({
      project: projectWithSecondAuthor,
      collaboratorIds: ["u-author-2"],
    });
    expect(
      decideWriteAccess({
        project: projectWithSecondAuthor,
        actor: actorOf("u-author-2"),
        action: "comment",
        mr: collaborated,
      }),
    ).toEqual({ allowed: true });
    expect(
      decideWriteAccess({
        project: projectWithSecondAuthor,
        actor: actorOf("u-author-2"),
        action: "toggle_thread_status",
        mr: collaborated,
      }),
    ).toEqual({ allowed: false, code: ErrorCodes.Forbidden });
  });

  it("发起人与被指派审稿人可以切换讨论串状态", () => {
    expect(
      decideWriteAccess({
        project,
        actor: actorOf("u-author"),
        action: "toggle_thread_status",
        mr,
      }),
    ).toEqual({ allowed: true });
    expect(
      decideWriteAccess({
        project,
        actor: actorOf("u-reviewer"),
        action: "toggle_thread_status",
        mr,
      }),
    ).toEqual({ allowed: true });
  });

  it("主编即使不是发起人也可以写评论（02 §11）", () => {
    expect(
      decideWriteAccess({ project, actor: actorOf("u-owner"), action: "comment", mr }),
    ).toEqual({ allowed: true });
  });

  it("与 MR 无关的成员写评论返回 404（不可见即 404）", () => {
    expect(
      decideWriteAccess({
        project: projectWithSecondAuthor,
        actor: actorOf("u-author-2"),
        action: "comment",
        mr,
      }),
    ).toEqual({ allowed: false, code: ErrorCodes.NotFound });
  });

  it("非发起人增删协作者返回 403，发起人允许", () => {
    expect(
      decideWriteAccess({
        project,
        actor: actorOf("u-owner"),
        action: "manage_collaborators",
        mr,
      }),
    ).toEqual({ allowed: false, code: ErrorCodes.Forbidden });
    expect(
      decideWriteAccess({
        project,
        actor: actorOf("u-author"),
        action: "manage_collaborators",
        mr,
      }),
    ).toEqual({ allowed: true });
  });

  it("终态 MR 不允许增删协作者（03 §2）", () => {
    const closed = makeMr({ project, status: Status.Closed });
    expect(
      decideWriteAccess({
        project,
        actor: actorOf("u-author"),
        action: "manage_collaborators",
        mr: closed,
      }),
    ).toEqual({ allowed: false, code: ErrorCodes.InvalidTransition });
  });

  it("归档项目写能力：不可见身份 404，可见成员 410 project_archived", () => {
    const archived = makeProject({ archived: true });
    const archivedMr = makeInReviewMr({ project: archived });
    const archivedBranch = makeBranch({ ownerId: "u-author", projectId: archived.projectId });

    expect(
      decideWriteAccess({
        project: archived,
        actor: actorOf("u-outsider"),
        action: "manage_members",
      }),
    ).toEqual({ allowed: false, code: ErrorCodes.NotFound });
    expect(
      decideWriteAccess({ project: archived, actor: actorOf("u-owner"), action: "manage_members" }),
    ).toEqual({ allowed: false, code: ErrorCodes.ProjectArchived });
    expect(
      decideWriteAccess({
        project: archived,
        actor: actorOf(null),
        action: "comment",
        mr: archivedMr,
      }),
    ).toEqual({ allowed: false, code: ErrorCodes.NotFound });
    expect(
      decideWriteAccess({
        project: archived,
        actor: actorOf("u-author"),
        action: "edit_branch",
        branch: archivedBranch,
        mr: archivedMr,
      }),
    ).toEqual({ allowed: false, code: ErrorCodes.ProjectArchived });
  });

  it("作者调用成员管理与交接返回 403，非成员返回 404（05 §5.2 / 01 §8）", () => {
    expect(
      decideWriteAccess({ project, actor: actorOf("u-author"), action: "manage_members" }),
    ).toEqual({ allowed: false, code: ErrorCodes.Forbidden });
    expect(
      decideWriteAccess({ project, actor: actorOf("u-outsider"), action: "manage_members" }),
    ).toEqual({ allowed: false, code: ErrorCodes.NotFound });
    expect(
      decideWriteAccess({
        project,
        actor: actorOf("u-author"),
        action: "transfer_ownership",
      }),
    ).toEqual({ allowed: false, code: ErrorCodes.Forbidden });
    expect(
      decideWriteAccess({ project, actor: actorOf("u-owner"), action: "transfer_ownership" }),
    ).toEqual({ allowed: true });
  });

  it("协作者候选非法返回 collaborator_invalid（02 §11）", () => {
    const targetMr = makeMr({ project: projectWithSecondAuthor });
    const add = (targetUserId: string | undefined) =>
      evaluateCollaboratorAdd({
        project: projectWithSecondAuthor,
        mr: targetMr,
        actor: actorOf("u-author"),
        targetUserId,
      });

    expect(add("u-reviewer")).toEqual({ allowed: false, code: ErrorCodes.CollaboratorInvalid });
    expect(add("u-author")).toEqual({ allowed: false, code: ErrorCodes.CollaboratorInvalid });
    expect(add("u-outsider")).toEqual({ allowed: false, code: ErrorCodes.CollaboratorInvalid });
    expect(add("u-author-2")).toEqual({ allowed: true });
  });

  it("移除不存在的协作者返回 collaborator_invalid", () => {
    expect(
      evaluateCollaboratorRemove({
        project,
        mr,
        actor: actorOf("u-author"),
        targetUserId: "u-author-2",
      }),
    ).toEqual({ allowed: false, code: ErrorCodes.CollaboratorInvalid });
  });
});
