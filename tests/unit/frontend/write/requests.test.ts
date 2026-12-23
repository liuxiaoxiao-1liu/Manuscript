import { describe, expect, it } from "vitest";

import {
  branchPath,
  commitBranchRequest,
  createBranchRequest,
  createInvitationRequest,
  createProjectRequest,
  leaveProjectRequest,
  projectApiBase,
  projectPath,
  removeMemberRequest,
  revokeInvitationRequest,
  transferOwnershipRequest,
} from "../../../../app/features/write/requests";

describe("项目与分支写请求构造", () => {
  it("创建项目省略 intro 时 body 只含 slug 与 name", () => {
    expect(createProjectRequest({ slug: "demo", name: "演示" })).toEqual({
      method: "POST",
      path: "/api/projects",
      body: { slug: "demo", name: "演示" },
    });
    expect(createProjectRequest({ slug: "demo", name: "演示", intro: undefined })?.body).toEqual({
      slug: "demo",
      name: "演示",
    });
    expect(createProjectRequest({ slug: "demo", name: "演示", intro: "" }).body).toEqual({
      slug: "demo",
      name: "演示",
    });
  });

  it("创建项目带 intro 时原样写入 body", () => {
    const spec = createProjectRequest({ slug: "demo", name: "演示", intro: "简介内容" });
    expect(spec).toEqual({
      method: "POST",
      path: "/api/projects",
      body: { slug: "demo", name: "演示", intro: "简介内容" },
    });
  });

  it("创建分支使用 URL 编码后的 slug", () => {
    expect(createBranchRequest({ slug: "a b", name: "第一章修订" })).toEqual({
      method: "POST",
      path: "/api/projects/a%20b/branches",
      body: { name: "第一章修订" },
    });
  });

  it("分支提交按数组顺序构造 paragraphs，保留 null 段落 ID 与空正文", () => {
    const spec = commitBranchRequest({
      slug: "demo",
      branchId: "branch/1",
      paragraphs: [
        { paragraph_id: "p-1", content: "第一段" },
        { paragraph_id: null, content: "" },
        { paragraph_id: "p-2", content: "第二段" },
      ],
    });
    expect(spec).toEqual({
      method: "POST",
      path: "/api/projects/demo/branches/branch%2F1/commits",
      body: {
        paragraphs: [
          { paragraph_id: "p-1", content: "第一段" },
          { paragraph_id: null, content: "" },
          { paragraph_id: "p-2", content: "第二段" },
        ],
      },
    });
    const paragraphs = (spec.body as { paragraphs: unknown[] }).paragraphs;
    expect(paragraphs).toHaveLength(3);
  });

  it("路径辅助函数一律编码不透明标识", () => {
    expect(projectApiBase("a/b")).toBe("/api/projects/a%2Fb");
    expect(projectPath("a/b")).toBe("/projects/a%2Fb");
    expect(branchPath("demo", "b/2")).toBe("/projects/demo/branches/b%2F2");
  });
});

describe("成员与邀请写请求构造", () => {
  it("移除成员为 DELETE 且无 body，用户 ID 做 URL 编码", () => {
    expect(removeMemberRequest({ slug: "demo", userId: "u/7" })).toEqual({
      method: "DELETE",
      path: "/api/projects/demo/members/u%2F7",
      body: null,
    });
  });

  it("所有权交接 body 只含 target_user_id", () => {
    const spec = transferOwnershipRequest({ slug: "demo", targetUserId: "user-2" });
    expect(spec).toEqual({
      method: "POST",
      path: "/api/projects/demo/ownership-transfer",
      body: { target_user_id: "user-2" },
    });
    expect(Object.keys(spec.body ?? {})).toEqual(["target_user_id"]);
  });

  it("创建邀请 body 键集固定为 role / identity_type / normalized_value / expires_in_hours", () => {
    const spec = createInvitationRequest({
      slug: "demo",
      role: "AUTHOR",
      identityType: "email",
      normalizedValue: "writer@example.test",
      expiresInHours: 24,
    });
    expect(spec).toEqual({
      method: "POST",
      path: "/api/projects/demo/invitations",
      body: {
        role: "AUTHOR",
        identity_type: "email",
        normalized_value: "writer@example.test",
        expires_in_hours: 24,
      },
    });
    expect(Object.keys(spec.body ?? {}).sort()).toEqual([
      "expires_in_hours",
      "identity_type",
      "normalized_value",
      "role",
    ]);
  });

  it("撤销邀请为 DELETE 且无 body，邀请 ID 做 URL 编码", () => {
    expect(revokeInvitationRequest({ slug: "demo", invitationId: "inv/9" })).toEqual({
      method: "DELETE",
      path: "/api/projects/demo/invitations/inv%2F9",
      body: null,
    });
  });

  it("退出项目为 POST 且无 body", () => {
    expect(leaveProjectRequest({ slug: "demo" })).toEqual({
      method: "POST",
      path: "/api/projects/demo/leave",
      body: null,
    });
  });
});
