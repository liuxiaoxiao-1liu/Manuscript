// 本文件由 scripts/gen-contracts.py 生成，禁止手工修改。
// 数据源：docs/dev/01-common.md, docs/dev/02-backend.md
// 重新生成：python3 scripts/gen-contracts.py

export const MR_STATUS = [
  "pending_assignment",
  "in_review_awaiting_reviewer",
  "in_review_awaiting_author",
  "approved_pending_merge",
  "approved_conflicted",
  "approved_self",
  "merged",
  "closed",
] as const;

export type MrStatus = (typeof MR_STATUS)[number];

export const CLOSE_REASON = [
  "owner_closed",
  "author_withdrawn",
  "system_closed",
] as const;

export type CloseReasonValue = (typeof CLOSE_REASON)[number];

export type CloseReason = CloseReasonValue | null;

export const EVENT_TYPE = [
  "mr_created",
  "reviewer_assigned",
  "assignment_rejected",
  "changes_requested",
  "resubmitted",
  "approved",
  "conflict_detected",
  "merged",
  "closed_by_owner",
  "withdrawn_by_author",
  "closed_by_system",
  "invitation_sent",
  "invitation_accepted",
  "member_removed",
  "ownership_transferred",
  "collaborator_added",
  "collaborator_removed",
] as const;

export type EventType = (typeof EVENT_TYPE)[number];

export const PROJECT_ROLE = [
  "OWNER",
  "AUTHOR",
  "REVIEWER",
  "READER",
] as const;

export type ProjectRole = (typeof PROJECT_ROLE)[number];

export const INVITE_ROLE = [
  "AUTHOR",
  "REVIEWER",
] as const;

export type InviteRole = (typeof INVITE_ROLE)[number];

export const THREAD_STATUS = [
  "open",
  "resolved",
] as const;

export type ThreadStatus = (typeof THREAD_STATUS)[number];

export const SOURCE_TYPE = [
  "branch_commit",
  "main_revision",
] as const;

export type SourceType = (typeof SOURCE_TYPE)[number];

export const ERROR_CODE = [
  "not_found",
  "forbidden",
  "missing_revision",
  "main_advanced",
  "conflict_detected",
  "self_review_no_longer_valid",
  "assignee_invalid",
  "invite_role_invalid",
  "page_size_exceeded",
  "invalid_cursor",
  "invite_invalid",
  "project_archived",
  "invalid_transition",
  "transfer_target_invalid",
  "active_mr_exists",
  "collaborator_invalid",
  "invalid_request",
  "unauthenticated",
  "invalid_credentials",
  "rate_limited",
] as const;

export type ErrorCode = (typeof ERROR_CODE)[number];

export const TRANSITION_ID = [
  "T1",
  "T2",
  "T3",
  "T4",
  "T5",
  "T6",
  "T7",
  "T8",
  "T9",
  "T10",
  "T11",
  "T12",
  "T13",
  "T14",
  "T15",
  "T16",
  "T16a",
  "T17",
  "T18",
  "T19",
  "T20",
  "T21",
] as const;

export type TransitionId = (typeof TRANSITION_ID)[number];


export interface MrStatusMeta {
  value: MrStatus;
  label: string;
  desc: string;
}

export const MR_STATUS_META: readonly MrStatusMeta[] = [
  { value: "pending_assignment", label: "待指派", desc: "已提交，等主编指定审稿人" },
  { value: "in_review_awaiting_reviewer", label: "审稿中·待我审", desc: "已指派，等审稿人处理" },
  { value: "in_review_awaiting_author", label: "审稿中·待我修改", desc: "审稿人要求修改，等发起人重新提交" },
  { value: "approved_pending_merge", label: "已通过待合并", desc: "审稿人通过，等主编合并" },
  { value: "approved_conflicted", label: "已通过·有冲突", desc: "已通过，但主干在同段落有变更" },
  { value: "approved_self", label: "已通过·自审", desc: "单人项目的自审态" },
  { value: "merged", label: "已合并", desc: "终态" },
  { value: "closed", label: "已关闭", desc: "终态，不可重开" },
];

export const ERROR_HTTP: Readonly<Record<ErrorCode, number>> = {
  not_found: 404,
  forbidden: 403,
  missing_revision: 400,
  main_advanced: 409,
  conflict_detected: 409,
  self_review_no_longer_valid: 409,
  assignee_invalid: 400,
  invite_role_invalid: 400,
  page_size_exceeded: 400,
  invalid_cursor: 400,
  invite_invalid: 410,
  project_archived: 410,
  invalid_transition: 409,
  transfer_target_invalid: 400,
  active_mr_exists: 409,
  collaborator_invalid: 400,
  invalid_request: 400,
  unauthenticated: 401,
  invalid_credentials: 401,
  rate_limited: 429,
};
