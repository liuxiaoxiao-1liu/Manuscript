/**
 * 01 §5 可见性矩阵的数据部分（19 资源 × 5 身份）与投影级别定义。
 *
 * 拆自 visibility.ts，仅为满足 AGENTS.md C-3 的文件长度约束；
 * 判定入口仍是 `decideResourceAccess`（visibility-access.ts）。
 */
import type { ResourceKind } from "./types";

export type FieldProjection = "full" | "restricted" | "whitelist";

/** 01 §5 矩阵的五列身份。 */
export type IdentityKind = "owner" | "author" | "reviewer" | "anonymous" | "non_member";

export type GrantScope = "all" | "related" | "authored" | "public_main" | "none";

export interface Grant {
  readonly visible: boolean;
  readonly projection: FieldProjection;
  readonly scope: GrantScope;
}

const ALL = (projection: FieldProjection = "full"): Grant => ({
  visible: true,
  projection,
  scope: "all",
});
const RELATED = (projection: FieldProjection = "full"): Grant => ({
  visible: true,
  projection,
  scope: "related",
});
/** 仅发起人本人可见：协作者不算（05 §5.1「协作者读取冲突面板」返回 404）。 */
const AUTHORED = (projection: FieldProjection = "full"): Grant => ({
  visible: true,
  projection,
  scope: "authored",
});
const PUBLIC_ONLY = (): Grant => ({ visible: true, projection: "whitelist", scope: "public_main" });
const HIDDEN: Grant = { visible: false, projection: "whitelist", scope: "none" };

export type VisibilityMatrix = Readonly<
  Record<ResourceKind, Readonly<Record<IdentityKind, Grant>>>
>;

/**
 * 01 §5 全矩阵。`related` 表示「按与具体资源的归属关系裁剪」，具体关系由
 * `relatedApplies` 判定；集合型资源（列表 / 搜索）必须改用下推作用域，
 * 不能逐条调用本矩阵。
 */
export const VISIBILITY_MATRIX: VisibilityMatrix = {
  project_basic_info: {
    owner: ALL("whitelist"),
    author: ALL("whitelist"),
    reviewer: ALL("whitelist"),
    anonymous: ALL("whitelist"),
    non_member: ALL("whitelist"),
  },
  public_main: {
    owner: ALL(),
    author: ALL(),
    reviewer: ALL(),
    anonymous: ALL(),
    non_member: ALL(),
  },
  main_paragraph_snapshot: {
    owner: ALL(),
    author: ALL(),
    reviewer: ALL(),
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  main_version_history: {
    owner: ALL("full"),
    author: ALL("whitelist"),
    reviewer: ALL("whitelist"),
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  branch_list: {
    owner: ALL(),
    author: RELATED(),
    reviewer: RELATED(),
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  branch_content: {
    owner: ALL(),
    author: RELATED(),
    reviewer: RELATED(),
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  commit_history: {
    owner: ALL(),
    author: RELATED(),
    reviewer: RELATED(),
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  mr_list: {
    owner: ALL(),
    author: RELATED(),
    reviewer: RELATED(),
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  mr_detail: {
    owner: ALL(),
    author: RELATED(),
    reviewer: RELATED(),
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  inline_comment: {
    owner: ALL(),
    author: RELATED(),
    reviewer: RELATED(),
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  mr_level_comment: {
    owner: ALL(),
    author: RELATED(),
    reviewer: RELATED(),
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  thread_status: {
    owner: ALL(),
    author: RELATED(),
    reviewer: RELATED(),
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  review_round: {
    owner: ALL(),
    author: RELATED(),
    reviewer: RELATED(),
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  conflict_panel: {
    owner: ALL("full"),
    author: AUTHORED("restricted"),
    reviewer: HIDDEN,
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  member_list: {
    owner: ALL(),
    author: HIDDEN,
    reviewer: HIDDEN,
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  project_role_assignment: {
    owner: ALL("full"),
    author: RELATED("restricted"),
    reviewer: RELATED("restricted"),
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  pending_invitation_sent: {
    owner: ALL(),
    author: HIDDEN,
    reviewer: HIDDEN,
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  invitation_token: {
    owner: ALL(),
    author: HIDDEN,
    reviewer: HIDDEN,
    anonymous: HIDDEN,
    non_member: HIDDEN,
  },
  project_search: {
    owner: ALL("full"),
    author: ALL("restricted"),
    reviewer: ALL("restricted"),
    anonymous: PUBLIC_ONLY(),
    non_member: PUBLIC_ONLY(),
  },
};

/** 02 §8：归档后只有公开页与项目基本信息可读，其余 410。 */
export const ARCHIVED_READABLE: readonly ResourceKind[] = ["project_basic_info", "public_main"];

/** 集合型资源：`related` 表示「按作用域下推过滤」，不做单资源归属判定。 */
export const COLLECTION_RESOURCES: readonly ResourceKind[] = [
  "branch_list",
  "mr_list",
  "project_search",
];

export const PROJECTION_RANK: Readonly<Record<FieldProjection, number>> = {
  whitelist: 1,
  restricted: 2,
  full: 3,
};

export const SCOPE_RANK: Readonly<Record<GrantScope, number>> = {
  none: 0,
  public_main: 1,
  related: 2,
  authored: 3,
  all: 4,
};
