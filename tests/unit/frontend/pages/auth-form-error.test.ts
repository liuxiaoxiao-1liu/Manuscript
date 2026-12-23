import { describe, expect, it } from "vitest";
import { ApiError } from "../../../../app/shared/api/client";
import { ERROR } from "../../../../app/features/contracts/values";
import {
  isInvalidCredentials,
  isRateLimited,
  loginErrorView,
  registerErrorView,
} from "../../../../app/features/auth/form-error";

const apiError = (
  code: ApiError["code"],
  requestId: string,
  message = "服务端内部说明不应透出",
): ApiError =>
  new ApiError({
    code,
    message,
    status: 400,
    requestId,
  });

describe("登录表单错误映射", () => {
  it("凭证错误固定「邮箱或密码不正确」，不区分账号是否存在", () => {
    const view = loginErrorView(apiError(ERROR.invalid_credentials, "req-login-1"));
    expect(view.message).toBe("邮箱或密码不正确");
    expect(view.requestId).toBe("req-login-1");
    expect(view.code).toBe("invalid_credentials");
    expect(view.message).not.toContain("不存在");
    expect(view.message).not.toContain("未注册");
  });

  it("登录限流固定「操作过于频繁，请稍后再试」", () => {
    const view = loginErrorView(apiError(ERROR.rate_limited, "req-login-2"));
    expect(view.message).toBe("操作过于频繁，请稍后再试");
    expect(view.requestId).toBe("req-login-2");
  });

  it("会话失效回落到共享策略文案", () => {
    const view = loginErrorView(apiError(ERROR.unauthenticated, "req-login-3"));
    expect(view.message).toBe("登录状态已失效，请重新登录");
  });
});

describe("注册表单错误映射", () => {
  it("注册重复固定「该邮箱不可用」，不透出服务端原始说明", () => {
    const view = registerErrorView(apiError(ERROR.invalid_request, "req-register-1"));
    expect(view.message).toBe("该邮箱不可用");
    expect(view.requestId).toBe("req-register-1");
    expect(view.code).toBe("invalid_request");
    expect(view.message).not.toContain("已注册");
    expect(view.message).not.toContain("已存在");
  });

  it("注册限流固定「操作过于频繁，请稍后再试」", () => {
    const view = registerErrorView(apiError(ERROR.rate_limited, "req-register-2"));
    expect(view.message).toBe("操作过于频繁，请稍后再试");
    expect(view.requestId).toBe("req-register-2");
  });

  it("CSRF 失败按共享策略提示无权", () => {
    const view = registerErrorView(apiError(ERROR.forbidden, "req-register-3"));
    expect(view.message).toBe("你没有执行该操作的权限");
  });
});

describe("错误分类辅助", () => {
  it("只把 invalid_credentials 认作凭证错误", () => {
    expect(isInvalidCredentials(apiError(ERROR.invalid_credentials, "r"))).toBe(true);
    expect(isInvalidCredentials(apiError(ERROR.invalid_request, "r"))).toBe(false);
    expect(isInvalidCredentials(apiError(ERROR.rate_limited, "r"))).toBe(false);
  });

  it("只把 rate_limited 认作限流", () => {
    expect(isRateLimited(apiError(ERROR.rate_limited, "r"))).toBe(true);
    expect(isRateLimited(apiError(ERROR.invalid_credentials, "r"))).toBe(false);
  });
});
