import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import {
  CLOSE_REASON,
  EVENT_TYPE,
  INVITE_ROLE,
  MR_STATUS,
  PROJECT_ROLE,
  SOURCE_TYPE,
  THREAD_STATUS,
} from "../contracts/enums";

export { INVITE_ROLE };

export const projectRoleEnum = pgEnum("project_role", PROJECT_ROLE);

// 02 §7：邀请只可授予 AUTHOR / REVIEWER，授 OWNER 属 400 invite_role_invalid。
// 取值直接来自 contracts 生成物 INVITE_ROLE（AGENTS.md D-10），不在本文件从
// PROJECT_ROLE 切片推导；独立枚举把限制落到库结构，避免脏数据入库。
export const inviteRoleEnum = pgEnum("invite_role", INVITE_ROLE);

export const mrStatusEnum = pgEnum("mr_status", MR_STATUS);
export const closeReasonEnum = pgEnum("close_reason", CLOSE_REASON);
export const eventTypeEnum = pgEnum("event_type", EVENT_TYPE);
export const threadStatusEnum = pgEnum("thread_status", THREAD_STATUS);

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    emailNormalized: text("email_normalized").notNull(),
    // 02 §14.2：只存带算法与参数前缀的 Argon2id 哈希，禁止明文或可逆形态。
    // 不可登录的存量行由迁移回填哨兵值后再收紧为 NOT NULL。
    passwordHash: text("password_hash").notNull(),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    displayName: text("display_name").notNull(),
    // 01 §7：每个用户单调递增的权限版本，默认 1；权限变化时在同一事务内原子递增。
    permissionVersion: integer("permission_version").notNull().default(1),
    ...timestamps,
  },
  (table) => [uniqueIndex("users_email_normalized_uq").on(table.emailNormalized)],
);

// 02 §14.3：会话只存身份，不存角色或权限；过期与撤销保留行用于审计，不物理删除。
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    tokenHash: text("token_hash").notNull(),
    csrfTokenHash: text("csrf_token_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // 02 §14.3：只用于审计，绝对有效期不随活动续期。
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("sessions_token_hash_uq").on(table.tokenHash),
    index("sessions_user_revoked_idx").on(table.userId, table.revokedAt),
  ],
);

export const projects = pgTable(
  "projects",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    intro: text("intro"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    mainRevisionSeq: integer("main_revision_seq").notNull().default(0),
    mainRevisionToken: text("main_revision_token").notNull(),
    ...timestamps,
  },
  (table) => [uniqueIndex("projects_slug_uq").on(table.slug)],
);

export const projectMembers = pgTable(
  "project_members",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    role: projectRoleEnum("role").notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("project_members_project_user_role_uq").on(
      table.projectId,
      table.userId,
      table.role,
    ),
    index("project_members_user_idx").on(table.userId),
  ],
);

// 02 §10：保留每次成员关系解除时刻，供通知隐藏谓词比较；重新加入不清除历史事件。
export const memberRemovalEvents = pgTable(
  "member_removal_events",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    removedAt: timestamp("removed_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("member_removal_events_project_user_removed_idx").on(
      table.projectId,
      table.userId,
      table.removedAt,
    ),
    index("member_removal_events_user_idx").on(table.userId),
  ],
);

export const invitations = pgTable(
  "invitations",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    tokenHash: text("token_hash").notNull(),
    inviteeIdentityType: text("invitee_identity_type").notNull(),
    normalizedValue: text("normalized_value").notNull(),
    role: inviteRoleEnum("role").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("invitations_token_hash_uq").on(table.tokenHash),
    index("invitations_project_idx").on(table.projectId),
  ],
);

export const branches = pgTable(
  "branches",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id),
    name: text("name").notNull(),
    abandonedMark: boolean("abandoned_mark").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("branches_project_idx").on(table.projectId),
    index("branches_owner_idx").on(table.ownerId),
  ],
);

export const branchCommits = pgTable(
  "branch_commits",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id),
    seq: integer("seq").notNull(),
    contentHash: text("content_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("branch_commits_branch_seq_uq").on(table.branchId, table.seq)],
);

export const paragraphs = pgTable(
  "paragraphs",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    tombstonedAt: timestamp("tombstoned_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("paragraphs_project_idx").on(table.projectId)],
);

// 02 §2.1.1：内容快照行，只追加；来源 ID 为多态引用，完整性由写入路径同事务保证。
const sourceTypeList = sql.raw(SOURCE_TYPE.map((value) => `'${value}'`).join(", "));

export const paragraphVersions = pgTable(
  "paragraph_versions",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    paragraphId: text("paragraph_id")
      .notNull()
      .references(() => paragraphs.id),
    sourceType: text("source_type", { enum: SOURCE_TYPE }).notNull(),
    sourceId: text("source_id").notNull(),
    position: integer("position").notNull(),
    content: text("content").notNull(),
    contentHash: text("content_hash").notNull(),
    isTombstone: boolean("is_tombstone").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // 02 §2.1.1：source_id 是项目内作用域，唯一索引必须含 project_id，否则跨项目撞键。
    uniqueIndex("paragraph_versions_source_paragraph_uq").on(
      table.projectId,
      table.sourceType,
      table.sourceId,
      table.paragraphId,
    ),
    uniqueIndex("paragraph_versions_source_position_uq").on(
      table.projectId,
      table.sourceType,
      table.sourceId,
      table.position,
    ),
    index("paragraph_versions_source_order_idx").on(
      table.projectId,
      table.sourceType,
      table.sourceId,
      table.position,
    ),
    index("paragraph_versions_paragraph_idx").on(
      table.paragraphId,
      table.sourceType,
      table.sourceId,
    ),
    // 02 §2.1.1：source_type 取值域来自 contracts 的 SOURCE_TYPE，不手写第二份（D-10）。
    check("paragraph_versions_source_type_check", sql`${table.sourceType} in (${sourceTypeList})`),
    check("paragraph_versions_position_check", sql`${table.position} >= 0`),
  ],
);

export const mainRevisions = pgTable(
  "main_revisions",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    seq: integer("seq").notNull(),
    token: text("token").notNull(),
    versionNo: integer("version_no").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.seq] }),
    uniqueIndex("main_revisions_token_uq").on(table.token),
  ],
);

export const mergeRequests = pgTable(
  "merge_requests",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id),
    assigneeId: text("assignee_id").references(() => users.id),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id),
    status: mrStatusEnum("status").notNull(),
    roundNumber: integer("round_number").notNull().default(1),
    approvedBaseToken: text("approved_base_token"),
    wasSelfReview: boolean("was_self_review").notNull().default(false),
    closeReason: closeReasonEnum("close_reason"),
    mergeSnapshot: jsonb("merge_snapshot").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("merge_requests_project_status_idx").on(table.projectId, table.status),
    index("merge_requests_assignee_status_idx").on(table.assigneeId, table.status),
    index("merge_requests_author_status_idx").on(table.authorId, table.status),
    index("merge_requests_branch_idx").on(table.branchId),
  ],
);

export const mergeRequestCollaborators = pgTable(
  "merge_request_collaborators",
  {
    mrId: text("mr_id")
      .notNull()
      .references(() => mergeRequests.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("merge_request_collaborators_mr_user_uq").on(table.mrId, table.userId),
    index("merge_request_collaborators_user_idx").on(table.userId),
  ],
);

export const mergeRequestRounds = pgTable(
  "merge_request_rounds",
  {
    id: text("id").primaryKey(),
    mrId: text("mr_id")
      .notNull()
      .references(() => mergeRequests.id),
    roundNumber: integer("round_number").notNull(),
    baseRevisionInternal: text("base_revision_internal"),
    headRevisionInternal: text("head_revision_internal"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedByEvent: text("voided_by_event"),
  },
  (table) => [uniqueIndex("merge_request_rounds_mr_round_uq").on(table.mrId, table.roundNumber)],
);

export const threads = pgTable(
  "threads",
  {
    id: text("id").primaryKey(),
    mrId: text("mr_id")
      .notNull()
      .references(() => mergeRequests.id),
    paragraphId: text("paragraph_id")
      .notNull()
      .references(() => paragraphs.id),
    status: threadStatusEnum("status").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("threads_mr_idx").on(table.mrId),
    index("threads_paragraph_idx").on(table.paragraphId),
  ],
);

export const comments = pgTable(
  "comments",
  {
    id: text("id").primaryKey(),
    mrId: text("mr_id")
      .notNull()
      .references(() => mergeRequests.id),
    roundNumber: integer("round_number").notNull(),
    paragraphId: text("paragraph_id").references(() => paragraphs.id),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id),
    threadId: text("thread_id").references(() => threads.id),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("comments_mr_idx").on(table.mrId),
    index("comments_paragraph_idx").on(table.paragraphId),
    index("comments_author_idx").on(table.authorId),
    index("comments_thread_idx").on(table.threadId),
  ],
);

export const notifications = pgTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    projectId: text("project_id").references(() => projects.id),
    eventType: eventTypeEnum("event_type").notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: text("resource_id").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    read: boolean("read").notNull().default(false),
    permanent: boolean("permanent").notNull().default(false),
  },
  (table) => [
    index("notifications_user_read_idx").on(table.userId, table.read),
    index("notifications_project_idx").on(table.projectId),
  ],
);

export const notificationOutbox = pgTable(
  "notification_outbox",
  {
    id: text("id").primaryKey(),
    opId: text("op_id").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    attempts: integer("attempts").notNull().default(0),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    deadAt: timestamp("dead_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("notification_outbox_op_id_uq").on(table.opId)],
);

export const mergeIdempotency = pgTable(
  "merge_idempotency",
  {
    mrId: text("mr_id")
      .notNull()
      .references(() => mergeRequests.id),
    clientRequestId: text("client_request_id").notNull(),
    resultJson: jsonb("result_json").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("merge_idempotency_mr_client_request_uq").on(table.mrId, table.clientRequestId),
    index("merge_idempotency_created_idx").on(table.createdAt),
  ],
);
