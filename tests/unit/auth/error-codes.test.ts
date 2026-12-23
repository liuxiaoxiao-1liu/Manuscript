import { describe, expect, it } from "vitest";

import { ERROR_CODE, ERROR_HTTP } from "@contracts/enums";
import {
  INVALID_CREDENTIALS,
  INVALID_REQUEST,
  RATE_LIMITED,
  UNAUTHENTICATED,
} from "@server/auth/error-codes";
import { FORBIDDEN } from "@server/repositories";

// D-10：错误码只能来自 contracts 生成物。认证段按固定顺序绑定，
// 这里逐条钉住取值与 HTTP 映射（01 §8），顺序漂移立即失败。
describe("认证错误码绑定（01 §8、02 §14）", () => {
  it("四个码的取值与 01 §8 认证段一致", () => {
    expect(INVALID_REQUEST).toBe("invalid_request");
    expect(UNAUTHENTICATED).toBe("unauthenticated");
    expect(INVALID_CREDENTIALS).toBe("invalid_credentials");
    expect(RATE_LIMITED).toBe("rate_limited");
  });

  it("HTTP 映射与 01 §8 一致", () => {
    expect(ERROR_HTTP[INVALID_REQUEST]).toBe(400);
    expect(ERROR_HTTP[UNAUTHENTICATED]).toBe(401);
    expect(ERROR_HTTP[INVALID_CREDENTIALS]).toBe(401);
    expect(ERROR_HTTP[RATE_LIMITED]).toBe(429);
    expect(ERROR_HTTP[FORBIDDEN]).toBe(403);
  });

  it("认证段位于 ERROR_CODE 末尾四项，且互不重复", () => {
    expect(ERROR_CODE).toHaveLength(20);
    expect(ERROR_CODE.slice(-4)).toEqual([
      "invalid_request",
      "unauthenticated",
      "invalid_credentials",
      "rate_limited",
    ]);
    expect(
      new Set([INVALID_REQUEST, UNAUTHENTICATED, INVALID_CREDENTIALS, RATE_LIMITED]).size,
    ).toBe(4);
  });

  it("401 的两个码可区分：未登录与会话失效不共用 invalid_credentials", () => {
    expect(UNAUTHENTICATED).not.toBe(INVALID_CREDENTIALS);
    expect(ERROR_HTTP[UNAUTHENTICATED]).toBe(ERROR_HTTP[INVALID_CREDENTIALS]);
  });
});
