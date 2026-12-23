import { describe, expect, it } from "vitest";

import { errorPolicy, type ErrorPolicyKind } from "../../../../app/shared/errors/policy";
import { ERROR_CODE, type ErrorCode } from "@contracts/enums";

interface PolicyCase {
  code: ErrorCode;
  kind: ErrorPolicyKind;
  message: string;
  refresh: boolean;
}

/** 03-frontend §11 与 04-uiux §3.4 的逐码断言。refresh 表示是否丢弃本地数据重新拉取（03 §6）。 */
const POLICY_CASES: readonly PolicyCase[] = [
  { code: "not_found", kind: "not_found", message: "内容不存在或已被移除", refresh: false },
  { code: "forbidden", kind: "forbidden", message: "你没有执行该操作的权限", refresh: false },
  { code: "missing_revision", kind: "refresh", message: "页面数据过期，请刷新", refresh: true },
  { code: "main_advanced", kind: "refresh", message: "主干已更新，请刷新后重试", refresh: true },
  {
    code: "conflict_detected",
    kind: "refresh",
    message: "合并请求出现冲突，页面将刷新",
    refresh: true,
  },
  {
    code: "self_review_no_longer_valid",
    kind: "refresh",
    message: "自审资格已失效，MR 退回待指派",
    refresh: true,
  },
  { code: "assignee_invalid", kind: "inline", message: "该成员不能作为审稿人", refresh: false },
  {
    code: "invite_role_invalid",
    kind: "inline",
    message: "邀请角色只能是作者或审稿人",
    refresh: false,
  },
  {
    code: "page_size_exceeded",
    kind: "inline",
    message: "页大小超过上限，已重置为第一页",
    refresh: true,
  },
  {
    code: "invalid_cursor",
    kind: "inline",
    message: "页码数据异常，已重置为第一页",
    refresh: true,
  },
  { code: "invite_invalid", kind: "invite_invalid", message: "链接无效", refresh: false },
  {
    code: "project_archived",
    kind: "read_only",
    message: "该项目已归档，仅可查看",
    refresh: false,
  },
  {
    code: "invalid_transition",
    kind: "refresh",
    message: "该操作已不可执行，页面将刷新",
    refresh: true,
  },
  {
    code: "transfer_target_invalid",
    kind: "inline",
    message: "交接对象必须是本项目的有效成员，且不能是自己",
    refresh: false,
  },
  {
    code: "active_mr_exists",
    kind: "inline",
    message: "单人项目同时只能有一个未完成请求",
    refresh: false,
  },
  {
    code: "collaborator_invalid",
    kind: "inline",
    message: "协作者只能是本项目的有效作者，且不能是发起人、当前审稿人或主编",
    refresh: false,
  },
  { code: "unauthenticated", kind: "login", message: "登录状态已失效，请重新登录", refresh: false },
  { code: "invalid_credentials", kind: "inline", message: "邮箱或密码不正确", refresh: false },
  {
    code: "invalid_request",
    kind: "inline",
    message: "填写内容不合规，请检查后重试",
    refresh: false,
  },
  { code: "rate_limited", kind: "inline", message: "操作过于频繁，请稍后再试", refresh: false },
];

describe("errorPolicy 20 个业务码", () => {
  it.each(POLICY_CASES)("$code 的策略为 $kind 且带文案", ({ code, kind, message, refresh }) => {
    const policy = errorPolicy(code);
    expect(policy.kind).toBe(kind);
    expect(policy.message).toBe(message);
    expect(policy.refresh === true).toBe(refresh);
  });

  it("契约里的 20 个业务码全部有策略，没有遗漏也没有多余分支", () => {
    expect(ERROR_CODE).toHaveLength(20);
    const decided = POLICY_CASES.map((item) => item.code);
    expect(new Set(decided).size).toBe(20);
    expect([...decided].sort()).toEqual([...ERROR_CODE].sort());
    for (const code of ERROR_CODE) {
      expect(errorPolicy(code).message.length).toBeGreaterThan(0);
    }
  });

  it("401 跳登录，403 原位提示，两者都不刷新页面", () => {
    expect(errorPolicy("not_found").kind).toBe("not_found");
    expect(errorPolicy("forbidden").kind).toBe("forbidden");
    expect(errorPolicy("unauthenticated").kind).toBe("login");
    expect(errorPolicy("forbidden").refresh).toBeUndefined();
    expect(errorPolicy("unauthenticated").refresh).toBeUndefined();
  });

  it("认证类三条文案不透露账号存在性，也不带剩余次数", () => {
    const credentials = errorPolicy("invalid_credentials").message;
    const request = errorPolicy("invalid_request").message;
    const limited = errorPolicy("rate_limited").message;

    expect(credentials).toBe("邮箱或密码不正确");
    expect(limited).toBe("操作过于频繁，请稍后再试");
    for (const message of [credentials, request, limited]) {
      expect(message).not.toContain("不存在");
      expect(message).not.toContain("未注册");
      expect(message).not.toContain("已注册");
      expect(message).not.toContain("已存在");
      expect(message).not.toMatch(/\d/);
    }
  });

  it("邀请失败统一提示链接无效，不区分过期 / 撤销 / 已用 / 身份不符", () => {
    expect(errorPolicy("invite_invalid")).toEqual({ kind: "invite_invalid", message: "链接无效" });
  });
});
