/**
 * 只读服务层的唯一出口。
 *
 * 本层只读：无写操作、无状态迁移、无 HTTP 上下文（07 §3）。错误一律以
 * `HttpBoundaryError`（携带业务码）向上抛，由 HTTP 边界映射为 01 §7 的错误信封。
 */
export { closeServiceDatabase, getServiceDatabase, getServiceDatabaseHandle } from "./deps";
export type { ReadServiceDeps } from "./deps";

export { SNAPSHOT_TOKEN_TTL_MS, createSnapshotTokenCodec } from "./snapshot-token";
export type {
  SnapshotExpectation,
  SnapshotTokenCodec,
  SnapshotTokenPayload,
} from "./snapshot-token";

export { normalizePageSize, resolvePageQuery } from "./list-query";
export type { PageContext, PageQuery, ResolvedPageQuery } from "./list-query";

export { getProjectOverview } from "./project-overview";
export { listActiveMembers } from "./members";
export { listMyProjects } from "./my-projects";
export { getMrDetail } from "./mr-detail";
export { listMergeRequests } from "./mr-list";
export { listNotifications } from "./notifications";

export { escapeLikePattern, normalizeSearchQuery, searchProject } from "./search";
export type {
  BranchParagraphSearchItem,
  CommentSearchItem,
  MainParagraphSearchItem,
  ProjectSearchItem,
  ProjectSearchQuery,
  ProjectSearchResult,
} from "./search";

export { listReceivedInvitations, listSentInvitations } from "./invitations";
export type {
  ReceivedInvitationItem,
  ReceivedInvitationListResult,
  SentInvitationItem,
  SentInvitationListResult,
} from "./invitations";

export { resolveViewerRelation } from "./viewer-relation";

export { createComment, listComments, setThreadStatus } from "./comments";
export type {
  CommentEntry,
  CommentListQuery,
  CommentListResult,
  CommentWriteDeps,
  CreateCommentInput,
  ThreadStatusResult,
} from "./comments";

export { getBranchDetail } from "./branches";
export type { BranchDetail, BranchParagraph } from "./branches";
export { listBranches } from "./branch-list";
export { getMrRounds } from "./mr-rounds";
export { getPublicProject } from "./public-page";
export type { PublicParagraph, PublicProjectPage } from "./public-page";

export { getConflictPanelForAuthor, getConflictPanelForOwner } from "./conflicts";
export type {
  AuthorConflictPanel,
  AuthorConflictSegment,
  AuthorMainHistoryEntry,
  OwnerConflictPanel,
  OwnerConflictSegment,
  OwnerMainHistoryEntry,
} from "./conflicts";

export type {
  ActiveMemberEntry,
  BranchLatestMr,
  BranchListItem,
  BranchListResult,
  MemberListResult,
  MergeRequestDetail,
  MergeRequestListItem,
  MergeRequestListResult,
  MergeRequestRoundsView,
  MrViewerRelation,
  MyProjectEntryView,
  NotificationEntry,
  NotificationListResult,
  ProjectOverview,
  RoundCompareEntry,
  RoundSnapshotParagraph,
} from "./dto";
