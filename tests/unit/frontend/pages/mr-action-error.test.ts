import { describe, expect, it } from "vitest";
import type { ErrorCode } from "@contracts/enums";

import { classifyActionError } from "../../../../app/features/mr/action-error";
import { ApiError } from "../../../../app/shared/api/client";

function apiError(code: ErrorCode, requestId = "req-1"): ApiError {
  return new ApiError({ code, message: "server message", status: 400, requestId });
}

describe("classifyActionError 错误分流（03-frontend §4/§11、04-uiux §3.4）", () => {
  it("not_found：统一 404，原位不提示，携带 requestId", () => {
    expect(classifyActionError(apiError("not_found", "rid-404"))).toEqual({
      code: "not_found",
      message: "内容不存在或已被移除",
      requestId: "rid-404",
      refresh: false,
      redirect: "notFound",
      inline: false,
    });
  });

  it("unauthenticated：跳登录并回原路径，不显示无权", () => {
    expect(classifyActionError(apiError("unauthenticated", "rid-401"))).toEqual({
      code: "unauthenticated",
      message: "登录状态已失效，请重新登录",
      requestId: "rid-401",
      refresh: false,
      redirect: "login",
      inline: false,
    });
  });

  it("forbidden：原位提示，不刷新不跳转", () => {
    expect(classifyActionError(apiError("forbidden", "rid-403"))).toEqual({
      code: "forbidden",
      message: "你没有执行该操作的权限",
      requestId: "rid-403",
      refresh: false,
      redirect: null,
      inline: true,
    });
  });

  it("main_advanced：提示主干已更新并刷新，不跳冲突页", () => {
    expect(classifyActionError(apiError("main_advanced", "rid-main"))).toEqual({
      code: "main_advanced",
      message: "主干已更新，请刷新后重试",
      requestId: "rid-main",
      refresh: true,
      redirect: null,
      inline: true,
    });
  });

  it("conflict_detected：刷新 MR 并跳冲突页", () => {
    expect(classifyActionError(apiError("conflict_detected", "rid-conflict"))).toEqual({
      code: "conflict_detected",
      message: "合并请求出现冲突，页面将刷新",
      requestId: "rid-conflict",
      refresh: true,
      redirect: "conflicts",
      inline: true,
    });
  });

  it("missing_revision / invalid_transition / self_review_no_longer_valid 刷新并原位提示", () => {
    expect(classifyActionError(apiError("missing_revision"))).toEqual({
      code: "missing_revision",
      message: "页面数据过期，请刷新",
      requestId: "req-1",
      refresh: true,
      redirect: null,
      inline: true,
    });
    expect(classifyActionError(apiError("invalid_transition"))).toEqual({
      code: "invalid_transition",
      message: "该操作已不可执行，页面将刷新",
      requestId: "req-1",
      refresh: true,
      redirect: null,
      inline: true,
    });
    expect(classifyActionError(apiError("self_review_no_longer_valid"))).toEqual({
      code: "self_review_no_longer_valid",
      message: "自审资格已失效，MR 退回待指派",
      requestId: "req-1",
      refresh: true,
      redirect: null,
      inline: true,
    });
  });

  it("业务校验类：原位提示带具体文案，不刷新", () => {
    expect(classifyActionError(apiError("assignee_invalid", "rid-a"))).toEqual({
      code: "assignee_invalid",
      message: "该成员不能作为审稿人",
      requestId: "rid-a",
      refresh: false,
      redirect: null,
      inline: true,
    });
    expect(classifyActionError(apiError("collaborator_invalid", "rid-c"))).toEqual({
      code: "collaborator_invalid",
      message: "协作者只能是本项目的有效作者，且不能是发起人、当前审稿人或主编",
      requestId: "rid-c",
      refresh: false,
      redirect: null,
      inline: true,
    });
    expect(classifyActionError(apiError("project_archived", "rid-p"))).toEqual({
      code: "project_archived",
      message: "该项目已归档，仅可查看",
      requestId: "rid-p",
      refresh: false,
      redirect: null,
      inline: true,
    });
  });
});
