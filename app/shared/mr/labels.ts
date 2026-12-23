// 枚举 → 界面文案。判断条件只允许用枚举值，中文只出现在这里（03-frontend §10、§13）。
// 文案取值见 04-uiux §3.1 与 03-frontend §7/§10。

import {
  CLOSE_REASON,
  EVENT_TYPE,
  MR_STATUS,
  MR_STATUS_META,
  type CloseReason,
  type EventType,
  type MrStatus,
} from "@contracts/enums";

import type { ViewerRelation } from "../api/types";

const [
  PENDING_ASSIGNMENT,
  IN_REVIEW_AWAITING_REVIEWER,
  IN_REVIEW_AWAITING_AUTHOR,
  APPROVED_PENDING_MERGE,
  APPROVED_CONFLICTED,
  APPROVED_SELF,
  MERGED,
  CLOSED,
] = MR_STATUS;

const [OWNER_CLOSED, AUTHOR_WITHDRAWN, SYSTEM_CLOSED] = CLOSE_REASON;

const [
  MR_CREATED,
  REVIEWER_ASSIGNED,
  ASSIGNMENT_REJECTED,
  CHANGES_REQUESTED,
  RESUBMITTED,
  APPROVED,
  CONFLICT_DETECTED,
  MERGED_EVENT,
  CLOSED_BY_OWNER,
  WITHDRAWN_BY_AUTHOR,
  CLOSED_BY_SYSTEM,
  INVITATION_SENT,
  INVITATION_ACCEPTED,
  MEMBER_REMOVED,
  OWNERSHIP_TRANSFERRED,
  COLLABORATOR_ADDED,
  COLLABORATOR_REMOVED,
] = EVENT_TYPE;

/** 01-common §4 的展示名，作为没有身份专属措辞时的回退值。 */
const CONTRACT_STATUS_LABELS: Record<MrStatus, string> = Object.fromEntries(
  MR_STATUS_META.map((meta) => [meta.value, meta.label]),
) as Record<MrStatus, string>;

interface StatusWording {
  owner: string;
  author: string;
  reviewer: string;
}

/**
 * 04-uiux §3.1 状态条文案表。
 * 空字符串表示该格在表中标为「不可见 / 不适用」：页面在这些格子里不应渲染状态条
 * （不可见即服务端 404，见 03 §2 与 §4），因此回退到 01 §4 展示名而不是把表格批注当文案。
 */
const STATUS_WORDING: Record<MrStatus, StatusWording> = {
  [PENDING_ASSIGNMENT]: {
    owner: "待指派",
    author: "待审（未指派审稿人）",
    reviewer: "",
  },
  [IN_REVIEW_AWAITING_REVIEWER]: {
    owner: "审稿中",
    author: "待审",
    reviewer: "待我审",
  },
  [IN_REVIEW_AWAITING_AUTHOR]: {
    owner: "审稿中",
    author: "待我修改",
    reviewer: "等待作者",
  },
  [APPROVED_PENDING_MERGE]: {
    owner: "待合并",
    author: "等待合并",
    reviewer: "已通过·待合并",
  },
  [APPROVED_CONFLICTED]: {
    owner: "有冲突",
    author: "待我解冲突",
    reviewer: "已通过·冲突待解",
  },
  [APPROVED_SELF]: {
    // 04 §3.1 发起人一列为「同左」：自审时发起人与主编是同一人。
    owner: "自审待合并",
    author: "自审待合并",
    reviewer: "",
  },
  [MERGED]: {
    owner: "已合并",
    author: "已合并",
    reviewer: "已通过·已合入",
  },
  [CLOSED]: {
    // 关闭态按 close_reason 显示；缺失原因时用 01 §4 展示名。
    owner: "",
    author: "",
    reviewer: "",
  },
};

const EVENT_LABELS: Record<EventType, string> = {
  [MR_CREATED]: "有新的合并请求待指派",
  [REVIEWER_ASSIGNED]: "你被指派审阅一个合并请求",
  [ASSIGNMENT_REJECTED]: "审稿人拒绝了指派",
  [CHANGES_REQUESTED]: "你的合并请求被要求修改",
  [RESUBMITTED]: "合并请求已重新提交",
  [APPROVED]: "合并请求已通过，待你合并",
  [CONFLICT_DETECTED]: "合并请求出现冲突",
  [MERGED_EVENT]: "合并请求已合并",
  [CLOSED_BY_OWNER]: "合并请求已被主编关闭",
  [WITHDRAWN_BY_AUTHOR]: "合并请求已被发起人撤回",
  [CLOSED_BY_SYSTEM]: "合并请求因成员变更被系统关闭",
  [INVITATION_SENT]: "你收到一个项目邀请",
  [INVITATION_ACCEPTED]: "邀请已被接受",
  [MEMBER_REMOVED]: "你已被移出项目",
  [OWNERSHIP_TRANSFERRED]: "项目主编已变更",
  [COLLABORATOR_ADDED]: "你被加入一个合并请求的协作",
  [COLLABORATOR_REMOVED]: "你已被移出该合并请求的协作",
};

const CLOSE_REASON_LABELS: Record<string, string> = {
  [OWNER_CLOSED]: "主编关闭",
  [AUTHOR_WITHDRAWN]: "作者撤回",
  [SYSTEM_CLOSED]: "系统关闭",
};

export interface MrStatusLabelOptions {
  /** 04 §3.1 的「待我修改（第 N 轮）」需要轮次号，缺失时不带后缀。 */
  roundNumber?: number | undefined;
  /** 关闭态按 close_reason 显示，缺失时用 01 §4 展示名。 */
  closeReason?: CloseReason | undefined;
}

function wordingFor(status: MrStatus, viewerRelation: ViewerRelation | undefined): string {
  const wording = STATUS_WORDING[status];
  if (viewerRelation === "owner") {
    return wording.owner;
  }
  if (viewerRelation === "author") {
    return wording.author;
  }
  if (viewerRelation === "assignee") {
    return wording.reviewer;
  }
  // 04 §3.1 没有协作者/读者列，回退到 01 §4 展示名（已登记为待定项，见交付说明）。
  return "";
}

export function closeReasonLabel(reason: CloseReason): string {
  if (reason === null) {
    return "未关闭";
  }
  return CLOSE_REASON_LABELS[reason] ?? "";
}

export function mrStatusLabel(
  status: MrStatus,
  viewerRelation?: ViewerRelation,
  options: MrStatusLabelOptions = {},
): string {
  if (status === CLOSED) {
    if (options.closeReason !== undefined) {
      return closeReasonLabel(options.closeReason);
    }
    return CONTRACT_STATUS_LABELS[CLOSED];
  }
  const wording = wordingFor(status, viewerRelation);
  if (wording.length === 0) {
    return CONTRACT_STATUS_LABELS[status];
  }
  if (
    status === IN_REVIEW_AWAITING_AUTHOR &&
    viewerRelation === "author" &&
    options.roundNumber !== undefined
  ) {
    return `${wording}（第 ${options.roundNumber} 轮）`;
  }
  return wording;
}

export function eventTypeLabel(event: EventType): string {
  return EVENT_LABELS[event];
}
