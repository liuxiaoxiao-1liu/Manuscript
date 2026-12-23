import { describe, expect, it } from "vitest";

import { resolveViewerRelation } from "@server/services";

import { makeMr, makeProject } from "../../factories";

describe("viewer_relation 优先级（03 §3 末行）", () => {
  const project = makeProject();

  it("发起人优先于主编：同一人既发起又主编时按 author 呈现", () => {
    const mr = makeMr({ authorId: "u-owner", assigneeId: "u-reviewer" });
    expect(resolveViewerRelation(mr, project, "u-owner")).toBe("author");
  });

  it("协作者优先于被指派审稿人", () => {
    const mr = makeMr({
      authorId: "u-author",
      assigneeId: "u-reviewer",
      collaboratorIds: ["u-reviewer"],
    });
    expect(resolveViewerRelation(mr, project, "u-reviewer")).toBe("collaborator");
  });

  it("被指派审稿人优先于主编", () => {
    const mr = makeMr({ authorId: "u-author", assigneeId: "u-owner" });
    expect(resolveViewerRelation(mr, project, "u-owner")).toBe("assignee");
  });

  it("与该 MR 无关系的有效主编按 owner 呈现", () => {
    const mr = makeMr({ authorId: "u-author", assigneeId: "u-reviewer" });
    expect(resolveViewerRelation(mr, project, "u-owner")).toBe("owner");
  });

  it("非成员与未登录落到 reader：无任何关系", () => {
    const mr = makeMr({ authorId: "u-author", assigneeId: "u-reviewer" });
    expect(resolveViewerRelation(mr, project, "u-outsider")).toBe("reader");
    expect(resolveViewerRelation(mr, project, null)).toBe("reader");
  });
});
