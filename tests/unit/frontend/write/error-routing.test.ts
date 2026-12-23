import { ERROR_CODE, type ErrorCode } from "@contracts/enums";
import { describe, expect, it } from "vitest";

import { ERROR } from "../../../../app/features/contracts/values";
import {
  classifyWriteError,
  type WriteErrorKind,
} from "../../../../app/features/write/error-routing";
import { ApiError } from "../../../../app/shared/api/client";
import { errorPolicy } from "../../../../app/shared/errors/policy";

const decisionOf = (code: ErrorCode, requestId = "req-1"): ReturnType<typeof classifyWriteError> =>
  classifyWriteError(new ApiError({ code, message: "server message", status: 400, requestId }));

describe("写失败错误分流（03-frontend §11）", () => {
  it("20 个业务码全部分流且只覆盖四类落点", () => {
    expect(ERROR_CODE).toHaveLength(20);
    const allowed: WriteErrorKind[] = ["login", "notFound", "readOnly", "inline"];
    for (const code of ERROR_CODE) {
      expect(allowed).toContain(decisionOf(code).kind);
    }
  });

  it("只有 unauthenticated 跳登录", () => {
    const loginCodes = ERROR_CODE.filter((code) => decisionOf(code).kind === "login");
    expect(loginCodes).toEqual([ERROR.unauthenticated]);
  });

  it("只有 not_found 落统一 404", () => {
    const notFoundCodes = ERROR_CODE.filter((code) => decisionOf(code).kind === "notFound");
    expect(notFoundCodes).toEqual([ERROR.not_found]);
  });

  it("只有 project_archived 进入只读置灰", () => {
    const readOnlyCodes = ERROR_CODE.filter((code) => decisionOf(code).kind === "readOnly");
    expect(readOnlyCodes).toEqual([ERROR.project_archived]);
  });

  it("403 / 400 / 业务校验类原位提示", () => {
    expect(decisionOf(ERROR.forbidden).kind).toBe("inline");
    expect(decisionOf(ERROR.invalid_request).kind).toBe("inline");
    expect(decisionOf(ERROR.invite_role_invalid).kind).toBe("inline");
    expect(decisionOf(ERROR.transfer_target_invalid).kind).toBe("inline");
    expect(decisionOf(ERROR.rate_limited).kind).toBe("inline");
  });

  it("保留业务码、策略文案与 requestId（不展示服务端 message）", () => {
    const decision = decisionOf(ERROR.transfer_target_invalid, "req-abc");
    expect(decision).toEqual({
      code: ERROR.transfer_target_invalid,
      kind: "inline",
      message: "交接对象必须是本项目的有效成员，且不能是自己",
      requestId: "req-abc",
    });
    expect(decisionOf(ERROR.invalid_request, "req-400")).toEqual({
      code: ERROR.invalid_request,
      kind: "inline",
      message: errorPolicy(ERROR.invalid_request).message,
      requestId: "req-400",
    });
    expect(decisionOf(ERROR.project_archived, "req-410")).toEqual({
      code: ERROR.project_archived,
      kind: "readOnly",
      message: "该项目已归档，仅可查看",
      requestId: "req-410",
    });
  });
});
