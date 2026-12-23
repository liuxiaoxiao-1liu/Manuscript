import { describe, expect, it } from "vitest";

import {
  hasCreateBranchErrors,
  hasCreateProjectErrors,
  hasInvitationErrors,
  isInviteRole,
  MAX_BRANCH_NAME_LENGTH,
  MAX_INVITATION_EXPIRES_HOURS,
  MAX_INVITATION_VALUE_LENGTH,
  MAX_PROJECT_INTRO_LENGTH,
  MAX_PROJECT_NAME_LENGTH,
  MAX_PROJECT_SLUG_LENGTH,
  parseInviteRole,
  PROJECT_SLUG_PATTERN,
  validateCreateBranch,
  validateCreateProject,
  validateInvitation,
} from "../../../../app/features/write/validation";

describe("创建项目表单校验", () => {
  it("合法输入无字段错误", () => {
    const errors = validateCreateProject({ slug: "my-essays", name: "我的文集", intro: "简介" });
    expect(errors).toEqual({});
    expect(hasCreateProjectErrors(errors)).toBe(false);
  });

  it("slug 边界：1 与 64 字符合法，65 字符非法", () => {
    expect(validateCreateProject({ slug: "a", name: "n", intro: "" }).slug).toBeUndefined();
    const maxSlug = "a".repeat(MAX_PROJECT_SLUG_LENGTH);
    expect(maxSlug).toHaveLength(64);
    expect(validateCreateProject({ slug: maxSlug, name: "n", intro: "" }).slug).toBeUndefined();
    expect(validateCreateProject({ slug: `${maxSlug}b`, name: "n", intro: "" }).slug).toBe(
      "项目标识不能超过 64 个字符",
    );
  });

  it("slug 仅允许小写字母、数字与连字符，首尾不得为连字符", () => {
    expect(PROJECT_SLUG_PATTERN.test("-demo")).toBe(false);
    expect(PROJECT_SLUG_PATTERN.test("demo-")).toBe(false);
    expect(PROJECT_SLUG_PATTERN.test("Demo")).toBe(false);
    expect(PROJECT_SLUG_PATTERN.test("de_mo")).toBe(false);
    expect(validateCreateProject({ slug: "-demo", name: "n", intro: "" }).slug).toBe(
      "项目标识仅允许小写字母、数字与连字符，且不能以连字符开头或结尾",
    );
    expect(validateCreateProject({ slug: "de-mo-1", name: "n", intro: "" }).slug).toBeUndefined();
    expect(validateCreateProject({ slug: "   ", name: "n", intro: "" }).slug).toBe(
      "请填写项目标识",
    );
  });

  it("name 非空白且不超过 128 字符", () => {
    expect(validateCreateProject({ slug: "demo", name: "   ", intro: "" }).name).toBe(
      "请填写项目名称",
    );
    expect(
      validateCreateProject({ slug: "demo", name: "n".repeat(MAX_PROJECT_NAME_LENGTH), intro: "" })
        .name,
    ).toBeUndefined();
    expect(
      validateCreateProject({
        slug: "demo",
        name: "n".repeat(MAX_PROJECT_NAME_LENGTH + 1),
        intro: "",
      }).name,
    ).toBe("项目名称不能超过 128 个字符");
  });

  it("intro 允许为空，超过 512 字符报错", () => {
    expect(validateCreateProject({ slug: "demo", name: "n", intro: "" }).intro).toBeUndefined();
    expect(
      validateCreateProject({
        slug: "demo",
        name: "n",
        intro: "x".repeat(MAX_PROJECT_INTRO_LENGTH),
      }).intro,
    ).toBeUndefined();
    expect(
      validateCreateProject({
        slug: "demo",
        name: "n",
        intro: "x".repeat(MAX_PROJECT_INTRO_LENGTH + 1),
      }).intro,
    ).toBe("项目简介不能超过 512 个字符");
  });

  it("hasCreateProjectErrors 仅在任一字段有错时为 true", () => {
    expect(hasCreateProjectErrors({})).toBe(false);
    expect(hasCreateProjectErrors({ slug: "err" })).toBe(true);
    expect(hasCreateProjectErrors({ name: "err" })).toBe(true);
    expect(hasCreateProjectErrors({ intro: "err" })).toBe(true);
  });
});

describe("创建分支表单校验", () => {
  it("合法名称无错误", () => {
    const errors = validateCreateBranch({ name: "第一章修订" });
    expect(errors).toEqual({});
    expect(hasCreateBranchErrors(errors)).toBe(false);
  });

  it("空白名称与超长名称被拒绝", () => {
    expect(validateCreateBranch({ name: "   " }).name).toBe("请填写分支名称");
    expect(validateCreateBranch({ name: "b".repeat(MAX_BRANCH_NAME_LENGTH) }).name).toBeUndefined();
    expect(validateCreateBranch({ name: "b".repeat(MAX_BRANCH_NAME_LENGTH + 1) }).name).toBe(
      "分支名称不能超过 128 个字符",
    );
  });

  it("控制字符被拒绝", () => {
    expect(validateCreateBranch({ name: "第一\n章" }).name).toBe("分支名称不得包含控制字符");
    expect(validateCreateBranch({ name: "第一\t章" }).name).toBe("分支名称不得包含控制字符");
  });
});

describe("邀请表单校验", () => {
  const valid = {
    role: "AUTHOR" as const,
    inviteeEmail: "writer@example.test",
    expiresInHours: "24",
  };

  it("合法输入无字段错误", () => {
    const errors = validateInvitation(valid);
    expect(errors).toEqual({});
    expect(hasInvitationErrors(errors)).toBe(false);
  });

  it("邮箱必填、长度上限与禁止控制字符", () => {
    expect(validateInvitation({ ...valid, inviteeEmail: "  " }).inviteeEmail).toBe(
      "请填写被邀请人的登录邮箱",
    );
    expect(
      validateInvitation({
        ...valid,
        inviteeEmail: "e".repeat(MAX_INVITATION_VALUE_LENGTH + 1),
      }).inviteeEmail,
    ).toBe("邮箱不能超过 320 个字符");
    expect(validateInvitation({ ...valid, inviteeEmail: "a\nb@example.test" }).inviteeEmail).toBe(
      "邮箱不得包含控制字符",
    );
    expect(
      validateInvitation({
        ...valid,
        inviteeEmail: "e".repeat(MAX_INVITATION_VALUE_LENGTH),
      }).inviteeEmail,
    ).toBeUndefined();
  });

  it("有效期必须为 1–720 的整数小时", () => {
    expect(validateInvitation({ ...valid, expiresInHours: "" }).expiresInHours).toBe(
      "有效期需为整数小时",
    );
    expect(validateInvitation({ ...valid, expiresInHours: "1.5" }).expiresInHours).toBe(
      "有效期需为整数小时",
    );
    expect(validateInvitation({ ...valid, expiresInHours: "0" }).expiresInHours).toBe(
      "有效期需在 1–720 小时之间",
    );
    expect(
      validateInvitation({ ...valid, expiresInHours: String(MAX_INVITATION_EXPIRES_HOURS + 1) })
        .expiresInHours,
    ).toBe("有效期需在 1–720 小时之间");
    expect(validateInvitation({ ...valid, expiresInHours: "1" }).expiresInHours).toBeUndefined();
    expect(
      validateInvitation({ ...valid, expiresInHours: String(MAX_INVITATION_EXPIRES_HOURS) })
        .expiresInHours,
    ).toBeUndefined();
  });

  it("邀请角色只接受 AUTHOR 与 REVIEWER", () => {
    expect(isInviteRole("AUTHOR")).toBe(true);
    expect(isInviteRole("REVIEWER")).toBe(true);
    expect(isInviteRole("OWNER")).toBe(false);
    expect(parseInviteRole("AUTHOR")).toBe("AUTHOR");
    expect(parseInviteRole("REVIEWER")).toBe("REVIEWER");
    expect(parseInviteRole("OWNER")).toBeNull();
    expect(parseInviteRole("")).toBeNull();
  });
});
