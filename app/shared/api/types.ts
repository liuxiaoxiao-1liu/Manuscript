// 服务端投影到前端的类型白名单，字段与服务层 DTO（server/services/dto.ts、branches.ts、
// public-page.ts）一致；命名约定见 01-common §7（snake_case）。
// 枚举一律引用 contracts/enums 生成物，禁止在此手写第二份枚举（AGENTS.md D-10）。

import type {
  CloseReason,
  EventType,
  InviteRole,
  MrStatus,
  ProjectRole,
  ThreadStatus,
} from "@contracts/enums";

/** 权限变更类响应携带的版本字段，字段与递增口径见 01-common §7、前端用法见 03-frontend §6。 */
export interface PermissionVersionCarrier {
  permission_version: number;
}

/** 列表信封，见 01-common §7：原样透传，前端不改名、不解析游标。 */
export interface ListEnvelope<T> {
  items: T[];
  total: number;
  next_cursor: string | null;
  snapshot_token: string;
}

/**
 * 「我与该 MR 的关系」，判定优先级见 03-frontend §3：发起人 > 协作者 > 被指派审稿人 > 主编。
 * 该值由服务端按当前请求方投影给出，前端只用于选择展示视角，不据此推断权限（03 §1）。
 */
export type ViewerRelation = "author" | "collaborator" | "assignee" | "owner" | "reader";

/** 公开页段落，键集白名单见 server/services/public-page.ts。 */
export interface PublicParagraph {
  paragraph_id: string;
  position: number;
  content: string;
}

/** 公开页项目信息，见 server/services/public-page.ts 与 01-common §5/§7。 */
export interface PublicProject {
  slug: string;
  name: string;
  intro: string | null;
  version_no: number;
  main_revision_token: string;
  updated_at: string;
  revision_token: string;
  paragraphs: PublicParagraph[];
}

/** 我的项目列表条目，见 server/services/dto.ts 的 MyProjectEntryView 与 01-common §5.1。 */
export interface MyProject {
  project_id: string;
  slug: string;
  name: string;
  roles: ProjectRole[];
  archived: boolean;
  read_only: boolean;
}

/** 项目概览白名单字段，见 server/services/dto.ts 的 ProjectOverview。 */
export interface ProjectOverview {
  slug: string;
  name: string;
  intro: string | null;
  archived: boolean;
  read_only: boolean;
  viewer_roles: ProjectRole[];
}

/**
 * 通知条目只带事件类型与时间，不带标题、正文、成员姓名、项目名，见 03-frontend §7。
 * 字段与 server/services/dto.ts 的 NotificationEntry 一致。
 */
export interface NotificationItem {
  notification_id: string;
  event_type: EventType;
  resource_type: string;
  resource_id: string;
  project_id: string | null;
  project_slug: string | null;
  occurred_at: string;
  read: boolean;
  permanent: boolean;
}

/** 未读数取列表顶层字段，与列表同源，禁止前端本地累加，见 03-frontend §7。 */
export interface NotificationList extends ListEnvelope<NotificationItem> {
  unread_count: number;
}

/** 有效成员条目，字段与 server/services/dto.ts 的 ActiveMemberEntry 一致。 */
export interface MemberSummary {
  user_id: string;
  display_name: string;
  roles: ProjectRole[];
  joined_at: string;
}

/** 成员列表无列表信封，只含 items 与 total（server/services/dto.ts 的 MemberListResult）。 */
export interface MemberList {
  items: MemberSummary[];
  total: number;
}

/** 分支段落，键集白名单见 server/services/branches.ts。 */
export interface BranchParagraph {
  paragraph_id: string;
  position: number;
  content: string;
}

/** 分支详情，字段与 server/services/branches.ts 的 BranchDetail 一致。 */
export interface BranchDetail {
  id: string;
  name: string;
  owner_id: string;
  abandoned_mark: boolean;
  writable: boolean;
  paragraphs: BranchParagraph[];
}

/** 合并请求列表行，字段与 server/services/dto.ts 的 MergeRequestListItem 一致。 */
export interface MergeRequestListItem {
  mr_id: string;
  project_id: string;
  status: MrStatus;
  round_number: number;
  self_review: boolean;
  close_reason: CloseReason;
  created_at: string;
  updated_at: string;
  viewer_relation: ViewerRelation;
}

/** 合并请求详情，字段与 server/services/dto.ts 的 MergeRequestDetail 一致。 */
export interface MergeRequestDetail extends MergeRequestListItem {
  author_id: string | null;
  assignee_id: string | null;
  main_revision_token: string;
  viewer_relations: ViewerRelation[];
}

/** 冲突面板单段差异，字段与 server/services/conflicts.ts 的段落 DTO 一致。 */
export interface ConflictSegment {
  paragraph_id: string;
  main_content: string;
  branch_content: string;
  anchor: number;
}

/** 冲突面板主干历史条目，受限版只含序号与 UTC 日期。 */
export interface ConflictMainHistoryEntry {
  version_no: number;
  date_utc: string;
}

/** 冲突面板受限版（发起人）：白名单键，不含竞争信息与来源标识（02 §9）。 */
export interface ConflictPanelRestricted {
  conflict_segments: ConflictSegment[];
  main_history: ConflictMainHistoryEntry[];
  resubmit_action: true;
}

/** 冲突面板全量版（主编非发起人），字段与 server/services/conflicts.ts 的 OwnerConflictPanel 一致。 */
export interface ConflictPanelOwnerFull {
  scope: "owner_full";
  conflict_segments: ConflictSegment[];
  competing_mr_ids: string[];
  queue_position: number | null;
  other_conflicts: { paragraph_id: string; mr_id: string }[];
  segment_owners: { paragraph_id: string; owner_id: string }[];
  main_history: (ConflictMainHistoryEntry & { source_mr_id: string | null })[];
  resubmit_action: false;
}

/** 冲突面板两版独立 DTO，见 01-common §5 与 02-backend §9。 */
export type ConflictPanel = ConflictPanelOwnerFull | ConflictPanelRestricted;

/** 创建项目响应，字段与 server/services/commands/projects/types.ts 的 CreateProjectResult 一致。 */
export interface CreateProjectResult {
  project_id: string;
  slug: string;
  name: string;
  intro: string | null;
  role: ProjectRole;
  main_revision_seq: number;
  main_revision_token: string;
  permission_version: number;
}

/** 创建分支响应，字段与 server/services/commands/branches/types.ts 的 CreateBranchResult 一致。 */
export interface CreateBranchResult {
  branch_id: string;
  project_id: string;
  name: string;
  owner_id: string;
  abandoned_mark: boolean;
}

/** 分支提交响应，字段与 server/services/commands/branches/types.ts 的 BranchCommitResult 一致。 */
export interface BranchCommitResult {
  commit_id: string;
  branch_id: string;
  seq: number;
  content_hash: string;
  paragraphs: BranchParagraph[];
}

/** 创建邀请响应（app/api/projects/[slug]/invitations/route.ts 成功体键集）。 */
export interface CreateInvitationResult {
  invitation_id: string;
  token: string | null;
  project_id: string;
  role: InviteRole;
  identity_type: string;
  normalized_value: string;
  expires_at: string;
}

/** 撤销邀请响应（app/api/projects/[slug]/invitations/[invitationId]/route.ts 成功体键集）。 */
export interface RevokeInvitationResult {
  invitation_id: string;
  revoked: boolean;
  replayed: boolean;
}

/** 评论条目，字段与 server/services/comments.ts 的 CommentEntry 一致（02 §11.1）。 */
export interface CommentEntry {
  comment_id: string;
  author_id: string;
  body: string;
  paragraph_id: string | null;
  thread_id: string | null;
  /** 02 §11.1：带 thread_id 的评论为所在讨论串状态；MR 级评论为 null。 */
  thread_status: ThreadStatus | null;
  round_number: number;
  created_at: string;
  voided: boolean;
}

export type CommentListResult = ListEnvelope<CommentEntry>;

/** 讨论串状态切换响应，字段与 server/services/comments.ts 的 ThreadStatusResult 一致。 */
export interface ThreadStatusResult {
  project_id: string;
  mr_id: string;
  thread_id: string;
  paragraph_id: string;
  status: ThreadStatus;
}

/** 主干段落搜索结果，字段与 server/services/search.ts 的 MainParagraphSearchItem 一致。 */
export interface MainParagraphSearchItem {
  kind: "paragraph";
  source: "main";
  paragraph_id: string;
  snippet: string;
}

/** 分支段落搜索结果，字段与 server/services/search.ts 的 BranchParagraphSearchItem 一致。 */
export interface BranchParagraphSearchItem {
  kind: "paragraph";
  source: "branch";
  branch_id: string;
  paragraph_id: string;
  snippet: string;
}

/** 评论搜索结果，字段与 server/services/search.ts 的 CommentSearchItem 一致。 */
export interface CommentSearchItem {
  kind: "comment";
  mr_id: string;
  comment_id: string;
  snippet: string;
}

/** 项目内搜索结果条目，字段与 server/services/search.ts 的 ProjectSearchItem 一致。 */
export type ProjectSearchItem =
  MainParagraphSearchItem | BranchParagraphSearchItem | CommentSearchItem;

export type ProjectSearchResult = ListEnvelope<ProjectSearchItem>;

/** 收到的待处理邀请条目，字段与 server/services/invitations.ts 的 ReceivedInvitationItem 一致。 */
export interface ReceivedInvitation {
  invitation_id: string;
  project_id: string;
  project_slug: string;
  project_name: string;
  role: InviteRole;
  expires_at: string;
  created_at: string;
}

/** 发出的待处理邀请条目，字段与 server/services/invitations.ts 的 SentInvitationItem 一致。 */
export interface SentInvitation {
  invitation_id: string;
  role: InviteRole;
  normalized_value: string;
  expires_at: string;
  created_at: string;
}

/** 分支列表行的关联 MR 摘要，字段与 server/services/dto.ts 的 BranchLatestMr 一致（02 §11.1）。 */
export interface BranchLatestMr {
  mr_id: string;
  status: MrStatus;
  round_number: number;
}

/** 分支列表条目，字段与 server/services/dto.ts 的 BranchListItem 一致（02 §11.1）。 */
export interface BranchListItem {
  branch_id: string;
  name: string;
  owner_id: string;
  owner_display_name: string;
  abandoned_mark: boolean;
  writable: boolean;
  latest_mr: BranchLatestMr | null;
  created_at: string;
}

export type BranchListResult = ListEnvelope<BranchListItem>;

/** 轮次对比中的段落快照，键集与 BranchParagraph 同形。 */
export interface RoundSnapshotParagraph {
  paragraph_id: string;
  position: number;
  content: string;
}

/** 轮次对比单轮条目，字段与 server/services/dto.ts 的 RoundCompareEntry 一致。 */
export interface RoundCompareEntry {
  round_number: number;
  created_at: string;
  voided: boolean;
  voided_at: string | null;
  paragraphs: RoundSnapshotParagraph[];
}

/** 轮次对比只读视图，字段与 server/services/dto.ts 的 MergeRequestRoundsView 一致。 */
export interface MergeRequestRoundsView {
  mr_id: string;
  rounds: RoundCompareEntry[];
}

/** 创建合并请求响应（POST /api/projects/[slug]/merge-requests 的 MrActionView）。 */
export interface CreateMrResult {
  project_id: string;
  mr_id: string;
  status: MrStatus;
  round_number: number;
  assignee_id: string | null;
  close_reason: CloseReason;
  self_review: boolean;
  was_self_review: boolean;
  collaborator_ids: string[];
}
