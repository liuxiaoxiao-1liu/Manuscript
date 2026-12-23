/**
 * 认证接口的请求载荷形状（07 §6）。
 *
 * 只表达「字段在不在、类型对不对、长度是否越界」；邮箱规范化、账号存在性、
 * 密码策略的最终裁决都在 server/auth（02 §14.1、§14.2），本模块不复制这些规则，
 * 只引用认证模块的常量与纯函数，避免两处阈值各自漂移。
 */
import { z } from "zod";

import { DEFAULT_AUTH_CONFIG } from "../auth/config";
import { MAX_EMAIL_LENGTH } from "../auth/email";
import { countCodePoints } from "../auth/password";
import { parseWith } from "./result";
import type { ParseResult } from "./result";

const PASSWORD_MIN_CODE_POINTS = DEFAULT_AUTH_CONFIG.password.minLength;
const PASSWORD_MAX_CODE_POINTS = DEFAULT_AUTH_CONFIG.password.maxLength;

/**
 * 02 §14.1 未定义 `display_name` 的取值来源与长度上限，这里是本层加的防御性上界，
 * 具体口径待 owner 在 02 §14.1 补齐（见交付说明「未覆盖项」）。
 */
export const MAX_DISPLAY_NAME_LENGTH = 128;

/**
 * 02 §14.2：登录路径不复用注册策略（历史账号可能短于当前下限），
 * 但必须有上界，否则超长入参会把一次 Argon2 计算放大成 CPU 消耗面（07 §6）。
 */
const LOGIN_PASSWORD_MAX_CODE_POINTS = 1024;

/** 02 §14.1：邮箱规范化（去空白 + 转小写）由 auth 服务完成，本层只校验最小形状。 */
export const emailSchema = z
  .string()
  .min(1)
  .max(MAX_EMAIL_LENGTH)
  .refine((value) => value.includes("@"), { message: "邮箱缺少 @" });

/** 02 §14.2：12–128 **码点**，不是 UTF-16 长度（12 个 emoji 合法）。 */
export const registerPasswordSchema = z.string().refine(
  (value) => {
    const length = countCodePoints(value);
    return length >= PASSWORD_MIN_CODE_POINTS && length <= PASSWORD_MAX_CODE_POINTS;
  },
  { message: `密码长度需为 ${PASSWORD_MIN_CODE_POINTS}–${PASSWORD_MAX_CODE_POINTS} 个码点` },
);

export const loginPasswordSchema = z.string().min(1).max(LOGIN_PASSWORD_MAX_CODE_POINTS);

export const displayNameSchema = z
  .string()
  .min(1)
  .max(MAX_DISPLAY_NAME_LENGTH)
  .refine((value) => value.trim().length > 0, { message: "显示名称不能只有空白" });

/** 严格对象：多带字段一律拒绝，防止出现「body 里藏着身份或角色」这类越界输入。 */
export const registerBodySchema = z.strictObject({
  email: emailSchema,
  password: registerPasswordSchema,
  display_name: displayNameSchema,
});

export type RegisterBody = z.output<typeof registerBodySchema>;

export function parseRegisterBody(input: unknown): ParseResult<RegisterBody> {
  return parseWith(registerBodySchema, input);
}

export const loginBodySchema = z.strictObject({
  email: emailSchema,
  password: loginPasswordSchema,
});

export type LoginBody = z.output<typeof loginBodySchema>;

export function parseLoginBody(input: unknown): ParseResult<LoginBody> {
  return parseWith(loginBodySchema, input);
}

/**
 * 02 §14.2：修改密码的载荷形状。
 * 当前密码只做「非空 + 上界」，新密码按注册同款 12–128 码点下限与上界校验；
 * 非法控制字符等策略细节仍由 server/auth 的 checkPasswordPolicy 最终裁决。
 */
export const changePasswordBodySchema = z.strictObject({
  current_password: loginPasswordSchema,
  new_password: registerPasswordSchema,
});

export type ChangePasswordBody = z.output<typeof changePasswordBodySchema>;

export function parseChangePasswordBody(input: unknown): ParseResult<ChangePasswordBody> {
  return parseWith(changePasswordBodySchema, input);
}
