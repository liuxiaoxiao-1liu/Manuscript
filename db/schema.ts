/**
 * 数据库结构入口：按职责拆分在 schema-core / schema-collaboration / schema-mr，
 * drizzle-kit 与本仓库统一从本文件导入。
 */
export {
  INVITE_ROLE,
  closeReasonEnum,
  eventTypeEnum,
  inviteRoleEnum,
  mrStatusEnum,
  projectRoleEnum,
  projects,
  sessions,
  threadStatusEnum,
  timestamps,
  users,
} from "./schema-core";
export {
  branchCommits,
  branches,
  invitations,
  mainRevisions,
  memberRemovalEvents,
  paragraphVersions,
  paragraphs,
  projectMembers,
} from "./schema-collaboration";
export {
  comments,
  mergeIdempotency,
  mergeRequestCollaborators,
  mergeRequestRounds,
  mergeRequests,
  notificationOutbox,
  notifications,
  threads,
} from "./schema-mr";
