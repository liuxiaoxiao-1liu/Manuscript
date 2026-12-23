// 二次确认的触发条件与文案。文案逐字取自 04-uiux §3.5；触发条件见 03-frontend §3 与 04-uiux §3.2。
// 本文件只做纯判定，不负责渲染或提交。

import type { MrStatus } from "@contracts/enums";

import type { ViewerRelation } from "../../shared/api/types";
import type { MrEntryId } from "../../shared/mr/actions";
import { STATUS } from "../contracts/values";

export const CONFIRM_WITHDRAW = "撤回后该合并请求将关闭，且不能重新打开。分支内容会保留。";
export const CONFIRM_CLOSE = "关闭后不能重新打开，如需继续请新建合并请求。";
export const CONFIRM_RETURN = "退回会作废审稿人已给出的通过，并进入新一轮评审。";
export const CONFIRM_MERGE_SELF_REVIEW = "这是单人项目的自审请求，合并后内容将直接发布到公开页。";
export const CONFIRM_MERGE_SELF_REVIEWED = "你正在合并自己审阅通过的请求。";
export const CONFIRM_REMOVE_COLLABORATOR = "移除后对方将立即失去该合并请求的访问权限。";

export interface ConfirmContext {
  readonly status: MrStatus;
  /**
   * 当前用户在该 MR 上持有的全部身份（与 shared/mr/actions.ts 的 MrActionsInput 同口径）。
   * 03-frontend §3 的「审稿人 + 主编」需要两份身份同时在，单值 viewer_relation 无法表达叠加。
   */
  readonly viewerRelations: readonly ViewerRelation[];
}

/** 合并的二次确认：自审（04-uiux §3.5「合并自审」）或审稿人 + 主编叠加（03 §3、04 §3.5）。 */
export const mergeConfirmMessage = (context: ConfirmContext): string | null => {
  if (context.status === STATUS.approved_self) {
    return CONFIRM_MERGE_SELF_REVIEW;
  }
  const isAssigneeAndOwner =
    context.viewerRelations.includes("assignee") &&
    context.viewerRelations.includes("owner") &&
    !context.viewerRelations.includes("author");
  return isAssigneeAndOwner ? CONFIRM_MERGE_SELF_REVIEWED : null;
};

/**
 * 入口级二次确认文案；返回 null 表示直接提交。
 * 撤回/关闭/退回/合并按 04 §3.5 与 04 §3.2 要求二次确认；移出协作者在协作面板单独用常量。
 */
export const entryConfirmMessage = (entryId: MrEntryId, context: ConfirmContext): string | null => {
  if (entryId === "withdraw" || entryId === "end-request-withdraw") {
    return CONFIRM_WITHDRAW;
  }
  if (entryId === "close" || entryId === "end-request-close") {
    return CONFIRM_CLOSE;
  }
  if (entryId === "return") {
    return CONFIRM_RETURN;
  }
  if (entryId === "merge") {
    return mergeConfirmMessage(context);
  }
  return null;
};
