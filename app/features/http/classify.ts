import type { ErrorCode } from "@contracts/enums";
import { errorPolicy, type ErrorPolicyKind } from "../../shared/errors/policy";
import { ERROR } from "../contracts/values";

// 页面表现复用共享错误策略（03-frontend §4/§11、04-uiux §3.4），本层只把策略 kind
// 收敛成页面能直接分支的几种，避免出现第二份「错误码 → 表现」表（AGENTS.md D-1）。
const NOT_FOUND_KIND = errorPolicy(ERROR.not_found).kind;
const LOGIN_KIND = errorPolicy(ERROR.unauthenticated).kind;
const READ_ONLY_KIND = errorPolicy(ERROR.project_archived).kind;
const INLINE_KIND: ErrorPolicyKind = "inline";

export type FailureKind = ErrorPolicyKind;

export const classifyFailure = (code: ErrorCode): FailureKind => {
  const { kind } = errorPolicy(code);
  if (kind === NOT_FOUND_KIND || kind === LOGIN_KIND || kind === READ_ONLY_KIND) {
    return kind;
  }
  return INLINE_KIND;
};

/** 只有 not_found 落统一 404 页（03 §4）。 */
export const shouldNotFound = (code: ErrorCode): boolean =>
  classifyFailure(code) === NOT_FOUND_KIND;

/** unauthenticated 与策略 kind 为 login 的码进入登录跳转（03 §4、01 §8）。 */
export const shouldRedirectToLogin = (code: ErrorCode): boolean =>
  classifyFailure(code) === LOGIN_KIND;

/** project_archived 只读，写入口置灰（03 §11）。 */
export const isReadOnlyFailure = (code: ErrorCode): boolean =>
  classifyFailure(code) === READ_ONLY_KIND;
