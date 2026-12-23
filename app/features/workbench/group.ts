// 审稿工作台分组纯逻辑：只保留 viewer_relation === "assignee" 的条目，按 04-uiux §3.1 的
// 审稿人状态文案顺序分组（选择动作见 03-frontend §13 反面清单：不按角色渲染，应指派关系过滤）。

import { MR_STATUS, type MrStatus } from "@contracts/enums";

import type { ApiError } from "../../shared/api/client";
import type { MergeRequestListItem, MyProject, ViewerRelation } from "../../shared/api/types";
import { mrStatusLabel } from "../../shared/mr/labels";
import { ERROR } from "../contracts/values";

const [
  ,
  IN_REVIEW_AWAITING_REVIEWER,
  IN_REVIEW_AWAITING_AUTHOR,
  APPROVED_PENDING_MERGE,
  APPROVED_CONFLICTED,
  ,
  MERGED,
] = MR_STATUS;

const ASSIGNEE_RELATION: ViewerRelation = "assignee";

export const WORKBENCH_STATUSES: readonly MrStatus[] = [
  IN_REVIEW_AWAITING_REVIEWER,
  IN_REVIEW_AWAITING_AUTHOR,
  APPROVED_PENDING_MERGE,
  APPROVED_CONFLICTED,
  MERGED,
];

export interface WorkbenchMrEntry {
  readonly projectSlug: string;
  readonly projectName: string;
  readonly mr: MergeRequestListItem;
}

export interface WorkbenchGroup {
  readonly status: MrStatus;
  readonly title: string;
  readonly items: WorkbenchMrEntry[];
}

const compareText = (left: string, right: string): number => {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
};

const compareEntries = (left: WorkbenchMrEntry, right: WorkbenchMrEntry): number => {
  const byUpdated = compareText(right.mr.updated_at, left.mr.updated_at);
  if (byUpdated !== 0) return byUpdated;
  const byProject = compareText(left.projectSlug, right.projectSlug);
  if (byProject !== 0) return byProject;
  return compareText(left.mr.mr_id, right.mr.mr_id);
};

export const filterAssigneeEntries = (entries: readonly WorkbenchMrEntry[]): WorkbenchMrEntry[] =>
  entries.filter((entry) => entry.mr.viewer_relation === ASSIGNEE_RELATION);

export const groupWorkbenchEntries = (entries: readonly WorkbenchMrEntry[]): WorkbenchGroup[] => {
  const assigneeEntries = filterAssigneeEntries(entries);
  return WORKBENCH_STATUSES.map((status) => ({
    status,
    title: mrStatusLabel(status, ASSIGNEE_RELATION),
    items: assigneeEntries.filter((entry) => entry.mr.status === status).sort(compareEntries),
  }));
};

export const countWorkbenchEntries = (groups: readonly WorkbenchGroup[]): number =>
  groups.reduce((total, group) => total + group.items.length, 0);

/**
 * 归档项目其余接口一律 410 `project_archived`（02-backend §8），工作台先跳过它，
 * 避免为必然失败的请求拖垮整页（03-frontend §4.1 失败分流只在 401/404 跳转）。
 */
export const shouldLoadWorkbenchProject = (project: Pick<MyProject, "archived">): boolean =>
  !project.archived;

/**
 * 列表已过「我的项目」但项目在加载 MR 前归档或成员关系已解除时的兜底：
 * 410 `project_archived` 与 404 `not_found` 视为该项目不可用，跳过而不是让整页失败。
 */
export const isTolerableWorkbenchProjectError = (error: ApiError): boolean =>
  error.code === ERROR.project_archived || error.code === ERROR.not_found;

export type WorkbenchProjectLoadResult =
  | { readonly kind: "ok"; readonly items: readonly MergeRequestListItem[] }
  | { readonly kind: "failure"; readonly error: ApiError };

export type WorkbenchProjectEntriesResult =
  | { readonly kind: "ok"; readonly entries: WorkbenchMrEntry[] }
  | { readonly kind: "failure"; readonly error: ApiError };

/** 单个项目的 MR 列表结果 → 工作台条目；可容忍错误返回空条目，其余错误原样上抛。 */
export const resolveWorkbenchProjectEntries = (
  project: Pick<MyProject, "slug" | "name">,
  result: WorkbenchProjectLoadResult,
): WorkbenchProjectEntriesResult => {
  if (result.kind === "failure") {
    if (isTolerableWorkbenchProjectError(result.error)) {
      return { kind: "ok", entries: [] };
    }
    return { kind: "failure", error: result.error };
  }
  return {
    kind: "ok",
    entries: result.items.map((mr) => ({
      projectSlug: project.slug,
      projectName: project.name,
      mr,
    })),
  };
};
