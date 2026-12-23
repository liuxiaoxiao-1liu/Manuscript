import { ERROR_CODE } from "@contracts/enums";
import { describe, expect, it } from "vitest";
import {
  classifyFailure,
  isReadOnlyFailure,
  shouldNotFound,
  shouldRedirectToLogin,
} from "../../../../app/features/http/classify";
import { ERROR } from "../../../../app/features/contracts/values";

describe("错误码到页面表现的边界", () => {
  it("20 个业务码里只有 not_found 落统一 404", () => {
    expect(ERROR_CODE).toHaveLength(20);
    const notFoundCodes = ERROR_CODE.filter((code) => classifyFailure(code) === "not_found");
    expect(notFoundCodes).toEqual([ERROR.not_found]);
  });

  it("unauthenticated 进入登录跳转分类", () => {
    expect(classifyFailure(ERROR.unauthenticated)).toBe("login");
    expect(shouldRedirectToLogin(ERROR.unauthenticated)).toBe(true);
    expect(shouldNotFound(ERROR.unauthenticated)).toBe(false);
  });

  it("invalid_credentials / invalid_request / rate_limited 原位提示", () => {
    expect(classifyFailure(ERROR.invalid_credentials)).toBe("inline");
    expect(classifyFailure(ERROR.invalid_request)).toBe("inline");
    expect(classifyFailure(ERROR.rate_limited)).toBe("inline");
  });

  it("forbidden 原位提示，不跳转也不跳登录", () => {
    expect(classifyFailure(ERROR.forbidden)).toBe("inline");
    expect(shouldRedirectToLogin(ERROR.forbidden)).toBe(false);
    expect(shouldNotFound(ERROR.forbidden)).toBe(false);
  });

  it("project_archived 为只读分类", () => {
    expect(classifyFailure(ERROR.project_archived)).toBe("read_only");
    expect(isReadOnlyFailure(ERROR.project_archived)).toBe(true);
  });

  it("业务失败与失效类错误均原位提示", () => {
    expect(classifyFailure(ERROR.invalid_transition)).toBe("inline");
    expect(classifyFailure(ERROR.invite_invalid)).toBe("inline");
    expect(classifyFailure(ERROR.main_advanced)).toBe("inline");
  });
});
