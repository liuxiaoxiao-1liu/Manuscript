// 状态 × 身份 → 可用入口。表来源 03-frontend §2，叠加规则来源 §3。
// 本文件只决定「显示哪些入口」，不判断能不能调用：越权与不可见由服务端裁决（03 §1）。
// 身份优先级（03 §3）：发起人 > 协作者 > 被指派审稿人 > 主编。

import { MR_STATUS, type MrStatus } from "@contracts/enums";

import type { ViewerRelation } from "../api/types";

export type MrEntryTone = "primary" | "danger" | "neutral";

export type MrEntryId =
  | "assign-reviewer"
  | "revoke-assignment"
  | "reassign"
  | "approve"
  | "request-changes"
  | "reject-assignment"
  | "resubmit"
  | "resolve-and-resubmit"
  | "merge"
  | "return"
  | "manage-collaborators"
  | "withdraw"
  | "close"
  | "end-request-withdraw"
  | "end-request-close";

export interface MrEntry {
  id: MrEntryId;
  label: string;
  tone: MrEntryTone;
}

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

/** 按钮文案见 04-uiux §3.2；tone 依据 06-design-system「Components」。 */
const ENTRY_CATALOG: Record<MrEntryId, { label: string; tone: MrEntryTone }> = {
  "assign-reviewer": { label: "指派审稿人", tone: "primary" },
  "revoke-assignment": { label: "撤销指派", tone: "neutral" },
  reassign: { label: "改派", tone: "neutral" },
  approve: { label: "通过", tone: "primary" },
  "request-changes": { label: "请求修改", tone: "danger" },
  "reject-assignment": { label: "拒绝指派", tone: "neutral" },
  resubmit: { label: "重新提交", tone: "primary" },
  "resolve-and-resubmit": { label: "解决后重新提交", tone: "primary" },
  merge: { label: "合并", tone: "primary" },
  return: { label: "退回", tone: "danger" },
  "manage-collaborators": { label: "协作管理", tone: "neutral" },
  withdraw: { label: "撤回", tone: "danger" },
  close: { label: "关闭", tone: "danger" },
  "end-request-withdraw": { label: "结束合并请求", tone: "danger" },
  "end-request-close": { label: "结束合并请求", tone: "danger" },
};

/** 渲染顺序：先动作分组，再终止类入口，避免同一格里的顺序随实现变化。 */
const ENTRY_ORDER: readonly MrEntryId[] = [
  "assign-reviewer",
  "revoke-assignment",
  "reassign",
  "approve",
  "request-changes",
  "reject-assignment",
  "resubmit",
  "resolve-and-resubmit",
  "merge",
  "return",
  "manage-collaborators",
  "withdraw",
  "close",
  "end-request-withdraw",
  "end-request-close",
];

const ENTRY_POSITION = new Map<MrEntryId, number>(ENTRY_ORDER.map((id, index) => [id, index]));

const RELATION_PRIORITY: readonly ViewerRelation[] = [
  "author",
  "collaborator",
  "assignee",
  "owner",
  "reader",
];

type MrStatusCells = Record<ViewerRelation, readonly MrEntryId[]>;

/**
 * 03 §2 状态 × 身份表格的逐格落值。
 * 空数组表示该格在表中是「只读详情」「工作台列表行」或「不可见」，没有可点击入口。
 */
const CELLS: Record<MrStatus, MrStatusCells> = {
  [PENDING_ASSIGNMENT]: {
    owner: ["assign-reviewer", "close"],
    author: ["withdraw", "manage-collaborators"],
    collaborator: [],
    assignee: [],
    reader: [],
  },
  [IN_REVIEW_AWAITING_REVIEWER]: {
    owner: ["revoke-assignment", "reassign", "close"],
    author: ["withdraw", "manage-collaborators"],
    collaborator: [],
    assignee: ["approve", "request-changes", "reject-assignment"],
    reader: [],
  },
  [IN_REVIEW_AWAITING_AUTHOR]: {
    owner: ["revoke-assignment", "reassign", "close"],
    author: ["resubmit", "withdraw", "manage-collaborators"],
    collaborator: [],
    assignee: [],
    reader: [],
  },
  [APPROVED_PENDING_MERGE]: {
    owner: ["merge", "return", "close"],
    author: ["withdraw", "manage-collaborators"],
    collaborator: [],
    assignee: [],
    reader: [],
  },
  [APPROVED_CONFLICTED]: {
    owner: ["return", "close"],
    author: ["resolve-and-resubmit", "withdraw", "manage-collaborators"],
    collaborator: [],
    assignee: [],
    reader: [],
  },
  [APPROVED_SELF]: {
    owner: ["merge", "close"],
    author: ["merge", "close"],
    collaborator: [],
    assignee: [],
    reader: [],
  },
  [MERGED]: {
    owner: [],
    author: [],
    collaborator: [],
    assignee: [],
    reader: [],
  },
  [CLOSED]: {
    owner: [],
    author: [],
    collaborator: [],
    assignee: [],
    reader: [],
  },
};

export interface MrActionsInput {
  status: MrStatus;
  /**
   * 单个身份，或该 MR 上同时持有的多个身份。
   * 叠加规则需要知道全部身份，例如「发起人 + 主编」只有一个终止入口（03 §3）。
   */
  viewerRelation: ViewerRelation | readonly ViewerRelation[];
}

function normalizeRelations(
  viewerRelation: ViewerRelation | readonly ViewerRelation[],
): ViewerRelation[] {
  const raw = typeof viewerRelation === "string" ? [viewerRelation] : viewerRelation;
  const relations: ViewerRelation[] = [];
  for (const relation of raw) {
    if (!relations.includes(relation)) {
      relations.push(relation);
    }
  }
  return relations;
}

function pickPrimary(relations: readonly ViewerRelation[]): ViewerRelation {
  for (const relation of RELATION_PRIORITY) {
    if (relations.includes(relation)) {
      return relation;
    }
  }
  return "reader";
}

function dedupe(ids: readonly MrEntryId[]): MrEntryId[] {
  const result: MrEntryId[] = [];
  for (const id of ids) {
    if (!result.includes(id)) {
      result.push(id);
    }
  }
  return result;
}

/**
 * 发起人 + 主编：以发起人视角呈现，撤回与关闭合并为唯一的「结束合并请求」，
 * 并抑制「撤销指派」「改派」（03 §3；同一动作只有一个入口见 04 §5.5）。
 * 其余入口按 §2 保留，否则主编无法给自己的请求指派审稿人或合并。
 */
function mergeAuthorOwnerCells(status: MrStatus): MrEntryId[] {
  const merged = dedupe([...CELLS[status]["author"], ...CELLS[status]["owner"]]).filter(
    (id) => id !== "withdraw" && id !== "close" && id !== "revoke-assignment" && id !== "reassign",
  );
  if (merged.length === 0) {
    return merged;
  }
  // 自审走关闭（记 owner_closed），其余走撤回（记 author_withdrawn），见 03 §3。
  merged.push(status === APPROVED_SELF ? "end-request-close" : "end-request-withdraw");
  return merged;
}

function resolveIds(status: MrStatus, relations: readonly ViewerRelation[]): MrEntryId[] {
  const hasOwner = relations.includes("owner");
  const hasAuthor = relations.includes("author");
  if (hasOwner && hasAuthor) {
    return mergeAuthorOwnerCells(status);
  }
  const primary = pickPrimary(relations);
  if (hasOwner && primary === "assignee") {
    // 审稿人 + 主编：以审稿人视角呈现，裁决区照常显示（03 §3）。
    return dedupe([...CELLS[status]["assignee"], ...CELLS[status]["owner"]]);
  }
  return [...CELLS[status][primary]];
}

function toEntries(ids: readonly MrEntryId[]): MrEntry[] {
  return [...ids]
    .sort((left, right) => (ENTRY_POSITION.get(left) ?? 0) - (ENTRY_POSITION.get(right) ?? 0))
    .map((id) => ({ id, label: ENTRY_CATALOG[id].label, tone: ENTRY_CATALOG[id].tone }));
}

/**
 * 当前身份在该状态下应看到的入口。
 * 返回空数组表示没有可点击入口（只读详情、工作台列表行或不可见）。
 */
export function resolveMrEntries({ status, viewerRelation }: MrActionsInput): MrEntry[] {
  const relations = normalizeRelations(viewerRelation);
  if (relations.length === 0) {
    return [];
  }
  return toEntries(resolveIds(status, relations));
}
