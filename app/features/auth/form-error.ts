import type { ErrorCode } from "@contracts/enums";
import type { ApiError } from "../../shared/api/client";
import { errorPolicy } from "../../shared/errors/policy";
import { ERROR } from "../contracts/values";

export interface FormErrorView {
  message: string;
  requestId: string;
  code: ErrorCode;
}

// 认证类三条文案固定（04-uiux §3.4），不转发服务端 error.message：
// 服务端文案一旦变化就可能泄露账号是否存在，前端必须保持三条硬约束。
const LOGIN_FAILED_MESSAGE = "邮箱或密码不正确";
const EMAIL_UNAVAILABLE_MESSAGE = "该邮箱不可用";
const RATE_LIMITED_MESSAGE = "操作过于频繁，请稍后再试";

const view = (error: ApiError, message: string): FormErrorView => ({
  message,
  requestId: error.requestId,
  code: error.code,
});

export const loginErrorView = (error: ApiError): FormErrorView => {
  if (error.code === ERROR.invalid_credentials) {
    return view(error, LOGIN_FAILED_MESSAGE);
  }
  if (error.code === ERROR.rate_limited) {
    return view(error, RATE_LIMITED_MESSAGE);
  }
  return view(error, errorPolicy(error.code).message);
};

export const registerErrorView = (error: ApiError): FormErrorView => {
  // 注册的 invalid_request 一律「该邮箱不可用」，不区分是否已注册（03 §11、02 §14.1）。
  if (error.code === ERROR.invalid_request) {
    return view(error, EMAIL_UNAVAILABLE_MESSAGE);
  }
  if (error.code === ERROR.rate_limited) {
    return view(error, RATE_LIMITED_MESSAGE);
  }
  return view(error, errorPolicy(error.code).message);
};

export const isRateLimited = (error: ApiError): boolean => error.code === ERROR.rate_limited;

export const isInvalidCredentials = (error: ApiError): boolean =>
  error.code === ERROR.invalid_credentials;
