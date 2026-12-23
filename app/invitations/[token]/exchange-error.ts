import type { ErrorCode } from "@contracts/enums";
import { ERROR } from "../../features/contracts/values";
import {
  isReadOnlyFailure,
  shouldNotFound,
  shouldRedirectToLogin,
} from "../../features/http/classify";

// 兑换失败的落点（03-frontend.md §4、01-common.md §8）：
// 401 只表示「未登录」，先登录再回本页，不能当成 404 或「链接无效」；
// 404 才是统一资源不存在；invite_invalid / invite_role_invalid 统一「链接无效」；
// 身份匹配且项目已归档按 project_archived 展示归档提示，不伪装成「链接无效」（03 §4）。
export const EXCHANGE_FAILURE = {
  login: "login",
  notFound: ERROR.not_found,
  invalid: "invalid",
  archived: "archived",
  unexpected: "unexpected",
} as const;

export type ExchangeFailure = (typeof EXCHANGE_FAILURE)[keyof typeof EXCHANGE_FAILURE];

export const classifyExchangeFailure = (code: ErrorCode): ExchangeFailure => {
  if (shouldRedirectToLogin(code)) return EXCHANGE_FAILURE.login;
  if (shouldNotFound(code)) return EXCHANGE_FAILURE.notFound;
  if (code === ERROR.invite_invalid || code === ERROR.invite_role_invalid) {
    return EXCHANGE_FAILURE.invalid;
  }
  if (isReadOnlyFailure(code)) return EXCHANGE_FAILURE.archived;
  return EXCHANGE_FAILURE.unexpected;
};
