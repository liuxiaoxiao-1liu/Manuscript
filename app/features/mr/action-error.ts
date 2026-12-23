// 动作写失败时的分流：只做策略归并，不重复定义错误码 → 表现表（AGENTS.md D-1）。
// 策略来自 app/shared/errors/policy.ts（03-frontend §4/§11、04-uiux §3.4）；跳转目标由页面执行。

import type { ErrorCode } from "@contracts/enums";

import type { ApiError } from "../../shared/api/client";
import { errorPolicy } from "../../shared/errors/policy";
import { ERROR } from "../contracts/values";

// 不用 ErrorPolicyKind 里的 "not_found" 拼写作为本模块的跳转 token：避免在 app 层写枚举裸字面量（AGENTS.md D-10）。
export type ActionErrorRedirect = "login" | "notFound" | "conflicts" | null;

export interface ActionErrorDecision {
  readonly code: ErrorCode;
  readonly message: string;
  readonly requestId: string;
  /** 为 true 时页面重新拉取当前页并重置提交状态（03-frontend §6、§11）。 */
  readonly refresh: boolean;
  /** 需要跳转的统一落点；null 表示留在本页。 */
  readonly redirect: ActionErrorRedirect;
  /** 为 true 时原位展示错误提示（含 requestId）。 */
  readonly inline: boolean;
}

export const classifyActionError = (error: ApiError): ActionErrorDecision => {
  const policy = errorPolicy(error.code);
  const base = {
    code: error.code,
    message: policy.message,
    requestId: error.requestId,
  };

  if (policy.kind === errorPolicy(ERROR.unauthenticated).kind) {
    // 03-frontend §4：401 跳登录并回原路径，不显示「无权」。
    return { ...base, refresh: false, redirect: "login", inline: false };
  }
  if (policy.kind === errorPolicy(ERROR.not_found).kind) {
    // 03-frontend §4：404 落统一「资源不存在」页，不区分无权与不存在。
    return { ...base, refresh: false, redirect: "notFound", inline: false };
  }
  if (error.code === ERROR.conflict_detected) {
    // 03-frontend §11：刷新 MR 并跳冲突页（04 §4：只有同段落才进冲突页，由服务端判定并给该码）。
    return { ...base, refresh: true, redirect: "conflicts", inline: true };
  }
  // 其余按 policy：refresh 为 true 的重新拉取并重置按钮（missing_revision / main_advanced /
  // invalid_transition / self_review_no_longer_valid 等）；forbidden、业务校验类原位提示。
  return {
    ...base,
    refresh: policy.refresh === true,
    redirect: null,
    inline: true,
  };
};
