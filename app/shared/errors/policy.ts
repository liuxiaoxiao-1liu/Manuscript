// 20 个业务码的前端处理策略，来源 03-frontend §4/§11、04-uiux §3.4、01-common §8。
// kind 决定页面怎么反应，message 是展示文案；refresh 为 true 时调用方需丢弃本地数据并重新拉取（03 §6）。
// 认证类文案必须保持统一口径：不区分账号是否存在，不展示剩余次数（04 §3.4）。

import { ERROR_CODE, type ErrorCode } from "@contracts/enums";

// kind 中有三项与业务码同名，直接复用契约常量，避免手写第二份枚举（AGENTS.md D-10）。
// "login" 表示跳登录页并在登录后回到原路径（03 §4）。
export type ErrorPolicyKind =
  | "refresh"
  | "inline"
  | "read_only"
  | "login"
  | typeof NOT_FOUND
  | typeof FORBIDDEN
  | typeof INVITE_INVALID;

export interface ErrorPolicy {
  kind: ErrorPolicyKind;
  message: string;
  refresh?: boolean;
}

const [
  NOT_FOUND,
  FORBIDDEN,
  MISSING_REVISION,
  MAIN_ADVANCED,
  CONFLICT_DETECTED,
  SELF_REVIEW_NO_LONGER_VALID,
  ASSIGNEE_INVALID,
  INVITE_ROLE_INVALID,
  PAGE_SIZE_EXCEEDED,
  INVALID_CURSOR,
  INVITE_INVALID,
  PROJECT_ARCHIVED,
  INVALID_TRANSITION,
  TRANSFER_TARGET_INVALID,
  ACTIVE_MR_EXISTS,
  COLLABORATOR_INVALID,
  INVALID_REQUEST,
  UNAUTHENTICATED,
  INVALID_CREDENTIALS,
  RATE_LIMITED,
] = ERROR_CODE;

const POLICIES: Record<ErrorCode, ErrorPolicy> = {
  // 404 落到统一「资源不存在」页，不区分无权与不存在（03 §4、§12）。
  [NOT_FOUND]: { kind: NOT_FOUND, message: "内容不存在或已被移除" },
  // 403 原位提示，页面不跳转（03 §4）；CSRF 令牌重取与重试由请求层负责，policy 不自动重试（03 §11）。
  [FORBIDDEN]: { kind: FORBIDDEN, message: "你没有执行该操作的权限" },
  // 401 只出现在认证接口与显式登录入口，跳登录并回原路径，不显示「无权」（03 §4、01 §8）。
  [UNAUTHENTICATED]: { kind: "login", message: "登录状态已失效，请重新登录" },
  // 登录失败统一提示，不区分账号是否存在（03 §11、04 §3.4）。
  [INVALID_CREDENTIALS]: { kind: "inline", message: "邮箱或密码不正确" },
  // 字段原因由服务端 error.message 按字段给出；这里是码级兜底，注册一律不透露邮箱是否已注册（03 §11）。
  [INVALID_REQUEST]: { kind: "inline", message: "填写内容不合规，请检查后重试" },
  // 限流提示不带剩余次数与账号信息（04 §3.4）。
  [RATE_LIMITED]: { kind: "inline", message: "操作过于频繁，请稍后再试" },
  [MISSING_REVISION]: { kind: "refresh", message: "页面数据过期，请刷新", refresh: true },
  [MAIN_ADVANCED]: { kind: "refresh", message: "主干已更新，请刷新后重试", refresh: true },
  // 同段落冲突要刷新后进冲突面板；跨段落只提示主干已更新（04 §4），因此这里只按刷新处理。
  [CONFLICT_DETECTED]: { kind: "refresh", message: "合并请求出现冲突，页面将刷新", refresh: true },
  [SELF_REVIEW_NO_LONGER_VALID]: {
    kind: "refresh",
    message: "自审资格已失效，MR 退回待指派",
    refresh: true,
  },
  [ASSIGNEE_INVALID]: { kind: "inline", message: "该成员不能作为审稿人" },
  [INVITE_ROLE_INVALID]: { kind: "inline", message: "邀请角色只能是作者或审稿人" },
  // 03 §11 把这两种归为实现错误：就地提示并重置为第一页，不改写页面结构。
  [PAGE_SIZE_EXCEEDED]: {
    kind: "inline",
    message: "页大小超过上限，已重置为第一页",
    refresh: true,
  },
  [INVALID_CURSOR]: { kind: "inline", message: "页码数据异常，已重置为第一页", refresh: true },
  // 邀请失败统一「链接无效」，不区分过期 / 撤销 / 已用 / 身份不符（03 §4）。
  [INVITE_INVALID]: { kind: INVITE_INVALID, message: "链接无效" },
  [PROJECT_ARCHIVED]: { kind: "read_only", message: "该项目已归档，仅可查看" },
  [INVALID_TRANSITION]: { kind: "refresh", message: "该操作已不可执行，页面将刷新", refresh: true },
  [TRANSFER_TARGET_INVALID]: {
    kind: "inline",
    message: "交接对象必须是本项目的有效成员，且不能是自己",
  },
  [ACTIVE_MR_EXISTS]: { kind: "inline", message: "单人项目同时只能有一个未完成请求" },
  // 03 §11 要求提示具体原因，但该业务码不区分非作者 / 是审稿人 / 是主编 / 超上限，
  // 只能给覆盖全部约束的文案；细分原因需服务端在 error.message 里给出（见交付说明）。
  [COLLABORATOR_INVALID]: {
    kind: "inline",
    message: "协作者只能是本项目的有效作者，且不能是发起人、当前审稿人或主编",
  },
};

export function errorPolicy(code: ErrorCode): ErrorPolicy {
  return POLICIES[code];
}
