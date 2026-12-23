// 写失败时的页面分流：复用共享错误策略（03-frontend §4/§11、04-uiux §3.4），
// 不新增第二份「错误码 → 表现」表（AGENTS.md D-1）。

import type { ErrorCode } from "@contracts/enums";

import type { ApiError } from "../../shared/api/client";
import { errorPolicy } from "../../shared/errors/policy";
import { isReadOnlyFailure, shouldNotFound, shouldRedirectToLogin } from "../http/classify";

// 不用 ErrorPolicyKind 里的枚举拼写作跳转 token，避免在 app 层写枚举裸字面量（AGENTS.md D-10）。
export type WriteErrorKind = "login" | "notFound" | "readOnly" | "inline";

export interface WriteErrorDecision {
  readonly code: ErrorCode;
  readonly kind: WriteErrorKind;
  readonly message: string;
  readonly requestId: string;
}

export const classifyWriteError = (error: ApiError): WriteErrorDecision => {
  const base = {
    code: error.code,
    message: errorPolicy(error.code).message,
    requestId: error.requestId,
  };
  if (shouldRedirectToLogin(error.code)) {
    return { ...base, kind: "login" };
  }
  if (shouldNotFound(error.code)) {
    return { ...base, kind: "notFound" };
  }
  if (isReadOnlyFailure(error.code)) {
    return { ...base, kind: "readOnly" };
  }
  return { ...base, kind: "inline" };
};
