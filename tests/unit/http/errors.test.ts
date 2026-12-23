import { describe, expect, it } from "vitest";
import { ERROR_CODE, MR_STATUS, type ErrorCode } from "@contracts/enums";
import {
  HttpBoundaryError,
  buildErrorEnvelope,
  errorHttpStatus,
  notVisible,
  toErrorResponse,
  visibleButForbidden,
} from "@server/http";

/** 断言取值来自 01 §8 的表格，与 contracts 生成物分开书写，才能证伪生成物。 */
const EXPECTED_HTTP: Record<ErrorCode, number> = {
  not_found: 404,
  forbidden: 403,
  missing_revision: 400,
  main_advanced: 409,
  conflict_detected: 409,
  self_review_no_longer_valid: 409,
  assignee_invalid: 400,
  invite_role_invalid: 400,
  page_size_exceeded: 400,
  invalid_cursor: 400,
  invite_invalid: 410,
  project_archived: 410,
  invalid_transition: 409,
  transfer_target_invalid: 400,
  active_mr_exists: 409,
  collaborator_invalid: 400,
  invalid_request: 400,
  unauthenticated: 401,
  invalid_credentials: 401,
  rate_limited: 429,
};

const LEAK_PATTERN = /stack|select |insert |update |postgres|pg_|node_modules|\.ts:|version/i;

function errorWithRequiredContext(code: ErrorCode): HttpBoundaryError {
  if (code === "main_advanced") {
    return new HttpBoundaryError(code, { currentMainRevisionToken: "rev-2" });
  }
  if (code === "invalid_transition") {
    return new HttpBoundaryError(code, { status: "merged" });
  }
  return new HttpBoundaryError(code);
}

describe("20 个错误码", () => {
  it("契约恰好 20 个码，且与断言表一一对应", () => {
    expect(ERROR_CODE).toHaveLength(20);
    expect([...ERROR_CODE].sort()).toEqual(Object.keys(EXPECTED_HTTP).sort());
  });

  it.each(ERROR_CODE)("%s 的 HTTP 状态与信封", (code) => {
    const expected = EXPECTED_HTTP[code];
    expect(errorHttpStatus(code)).toBe(expected);

    const response = toErrorResponse(errorWithRequiredContext(code), "rid-1");
    expect(response.status).toBe(expected);
    expect(response.headers["X-Request-Id"]).toBe("rid-1");
    expect(Object.keys(response.body)).toEqual(["error"]);
    expect(response.body.error.code).toBe(code);
    expect(response.body.error.requestId).toBe("rid-1");
    expect(response.body.error.message).not.toBe("");
    expect(response.body.error.message).not.toMatch(/[\u4e00-\u9fa5]/);
  });

  it("非迁移类错误体的键集恰好是 code/message/requestId", () => {
    for (const code of ERROR_CODE) {
      if (code === "main_advanced" || code === "invalid_transition") {
        continue;
      }
      const response = toErrorResponse(new HttpBoundaryError(code), "rid-2");
      expect(Object.keys(response.body.error)).toEqual(["code", "message", "requestId"]);
    }
  });

  it("status 只随 invalid_transition 出现，且取值来自状态枚举", () => {
    const response = toErrorResponse(
      new HttpBoundaryError("invalid_transition", { status: "closed" }),
      "rid-3",
    );
    expect(Object.keys(response.body.error)).toEqual(["code", "message", "requestId", "status"]);
    expect(response.body.error.status).toBe("closed");
    expect(MR_STATUS).toContain(response.body.error.status);
  });

  it("current_main_revision_token 只随 main_advanced 出现", () => {
    const response = toErrorResponse(
      new HttpBoundaryError("main_advanced", { currentMainRevisionToken: "rev-9" }),
      "rid-4",
    );
    expect(Object.keys(response.body.error)).toEqual([
      "code",
      "message",
      "requestId",
      "current_main_revision_token",
    ]);
    expect(response.body.error.current_main_revision_token).toBe("rev-9");
  });
});

describe("信封约束", () => {
  it("status 出现在其他码上直接抛错，避免 404 泄露状态", () => {
    expect(() => buildErrorEnvelope("not_found", { requestId: "r", status: "merged" })).toThrow(
      TypeError,
    );
    expect(() =>
      buildErrorEnvelope("forbidden", { requestId: "r", status: "approved_self" }),
    ).toThrow(TypeError);
  });

  it("status 取值不在枚举内直接抛错", () => {
    expect(() =>
      buildErrorEnvelope("invalid_transition", { requestId: "r", status: "ghost" as never }),
    ).toThrow(TypeError);
  });

  it("current_main_revision_token 出现在其他码或缺席时抛错", () => {
    expect(() =>
      buildErrorEnvelope("conflict_detected", {
        requestId: "r",
        currentMainRevisionToken: "rev-1",
      }),
    ).toThrow(TypeError);
    expect(() => buildErrorEnvelope("main_advanced", { requestId: "r" })).toThrow(TypeError);
    expect(() =>
      buildErrorEnvelope("main_advanced", { requestId: "r", currentMainRevisionToken: "" }),
    ).toThrow(TypeError);
  });

  it("缺少 requestId 直接抛错", () => {
    expect(() => buildErrorEnvelope("not_found", { requestId: "" })).toThrow(TypeError);
    expect(() => buildErrorEnvelope("not_found", { requestId: "   " })).toThrow(TypeError);
  });

  it("16 个码的错误体都不含堆栈、SQL、表结构与依赖版本", () => {
    for (const code of ERROR_CODE) {
      const serialized = JSON.stringify(toErrorResponse(errorWithRequiredContext(code), "rid-5"));
      expect(serialized).not.toMatch(LEAK_PATTERN);
      expect(serialized).not.toContain("\n");
    }
  });

  it("内部 cause 只留在异常上，不进响应体", () => {
    const error = notVisible({ detail: "internal-cause-xyz" });
    expect((error as Error & { cause?: unknown }).cause).toEqual({ detail: "internal-cause-xyz" });
    const response = toErrorResponse(error, "rid-6");
    expect(JSON.stringify(response.body)).not.toContain("internal-cause-xyz");
  });
});

describe("404 与 403 边界", () => {
  it("不可见走 404 not_found，可见无权走 403 forbidden，互不替代", () => {
    const missing = toErrorResponse(notVisible(), "rid-404");
    const denied = toErrorResponse(visibleButForbidden(), "rid-403");

    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("not_found");
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("forbidden");
    expect(Object.keys(missing.body.error)).not.toContain("status");
    expect(Object.keys(denied.body.error)).not.toContain("status");
  });

  it("不可见的响应体不因原因不同而产生差异", () => {
    const a = toErrorResponse(notVisible({ reason: "not-member" }), "rid-same");
    const b = toErrorResponse(notVisible({ reason: "resource-missing" }), "rid-same");
    expect(JSON.stringify(a.body)).toBe(JSON.stringify(b.body));
  });
});
