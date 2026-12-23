/**
 * 只读服务的对外 DTO。
 *
 * 字段取舍都以白名单方式写死在这里，避免「顺手把整行返回」：
 * 01 §5（项目基本信息只出白名单字段）、02 §6（通知载荷不含标题 / 正文 / 成员名 / 项目名）、
 * 01 §7（不透明 ID、UTC 时间）。
 */
import type { CloseReason, EventType, MrStatus, ProjectRole } from "@contracts/enums";
import type { ListEnvelope } from "@server/http";

/** 01 §5 第 1 行「项目基本信息（白名单字段）」的落点。 */
export interface ProjectOverview {
  readonly slug: string;
  readonly name: string;
  readonly intro: string | null;
  readonly archived: boolean;
  /** 02 §8：归档项目只剩公开页与基本信息可读，前端据此进入只读态。 */
  readonly read_only: boolean;
  /** 01 §2：读者即「无角色」，所以非成员的并集是空数组。 */
  readonly viewer_roles: readonly ProjectRole[];
}

/** 01 §5.2：成员列表只含有效成员。 */
export interface ActiveMemberEntry {
  readonly user_id: string;
  readonly roles: readonly ProjectRole[];
  readonly joined_at: string;
}

export interface MemberListResult {
  readonly items: readonly ActiveMemberEntry[];
  readonly total: number;
}

/** 01 §5.1：我的项目 = 自己参与的全部项目 + 各自角色；归档条目只读。 */
export interface MyProjectEntryView {
  readonly project_id: string;
  readonly slug: string;
  readonly name: string;
  readonly roles: readonly ProjectRole[];
  readonly archived: boolean;
  readonly read_only: boolean;
}

export interface MyProjectListResult {
  readonly items: readonly MyProjectEntryView[];
  readonly total: number;
}

/** 03 §3：判定「我与该 MR 的关系」的优先级。 */
export type MrViewerRelation = "author" | "collaborator" | "assignee" | "owner" | "reader";

export interface MergeRequestListItem {
  readonly mr_id: string;
  readonly project_id: string;
  readonly status: MrStatus;
  readonly round_number: number;
  /** 01 §4：派生字段恒等于 `status == approved_self`。 */
  readonly self_review: boolean;
  readonly close_reason: CloseReason;
  readonly created_at: string;
  readonly updated_at: string;
  readonly viewer_relation: MrViewerRelation;
}

/**
 * 01 §5 第 16 行「项目角色归属」：发起人 / 审稿人只按 `roleAssignmentScope` 看到
 * 自己有权知道的角色归属，因此 `author_id` / `assignee_id` 可能为 null（不可见，非不存在）。
 */
export interface MergeRequestDetail extends MergeRequestListItem {
  readonly author_id: string | null;
  readonly assignee_id: string | null;
  /** 01 §7：对外主干版本标识，用于合并 CAS；与详情同一次读查询取回。 */
  readonly main_revision_token: string;
  /**
   * 03 §3：当前用户对该 MR 的全部有效关系，按 03 §3 优先级排序，
   * 首项恒等于 `viewer_relation`；只含当前用户自身关系，不暴露他人角色。
   */
  readonly viewer_relations: readonly MrViewerRelation[];
}

/** 02 §6：只存事件类型与不透明 ID，不含任何正文、名称与邮箱。 */
export interface NotificationEntry {
  readonly notification_id: string;
  readonly event_type: EventType;
  readonly resource_type: string;
  readonly resource_id: string;
  readonly project_id: string | null;
  /** 01 §7：对外寻址项目只用 slug；账号级通知无项目时为 null。 */
  readonly project_slug: string | null;
  readonly occurred_at: string;
  readonly read: boolean;
  readonly permanent: boolean;
}

/** 02 §10：分支列表行的关联 MR 摘要，只从当前请求方可见的 MR 中取最新一条。 */
export interface BranchLatestMr {
  readonly mr_id: string;
  readonly status: MrStatus;
  readonly round_number: number;
}

/** 02 §11.1：分支列表条目（`GET /api/projects/[slug]/branches`）。 */
export interface BranchListItem {
  readonly branch_id: string;
  readonly name: string;
  readonly owner_id: string;
  readonly owner_display_name: string;
  readonly abandoned_mark: boolean;
  readonly writable: boolean;
  readonly latest_mr: BranchLatestMr | null;
  readonly created_at: string;
}

export type BranchListResult = ListEnvelope<BranchListItem>;

/** 02 §11.1：轮次对比中单轮段落快照，键集与 `BranchParagraph` 同形。 */
export interface RoundSnapshotParagraph {
  readonly paragraph_id: string;
  readonly position: number;
  readonly content: string;
}

export interface RoundCompareEntry {
  readonly round_number: number;
  readonly created_at: string;
  readonly voided: boolean;
  readonly voided_at: string | null;
  readonly paragraphs: readonly RoundSnapshotParagraph[];
}

/** 02 §11.1：轮次对比只读视图（`GET /api/projects/[slug]/merge-requests/[mrId]/rounds`）。 */
export interface MergeRequestRoundsView {
  readonly mr_id: string;
  readonly rounds: readonly RoundCompareEntry[];
}

export type MergeRequestListResult = ListEnvelope<MergeRequestListItem>;

export interface NotificationListResult extends ListEnvelope<NotificationEntry> {
  /** 03 §7：与列表同源，取接口顶层字段，不在前端或调用方累加。 */
  readonly unread_count: number;
}
