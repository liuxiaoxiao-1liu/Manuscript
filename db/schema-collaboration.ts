import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { SOURCE_TYPE } from "../contracts/enums";
import { inviteRoleEnum, projectRoleEnum, projects, users } from "./schema-core";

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
    // 01 §5.1 收到的待处理邀请：按收件人邮箱过滤 + expires_at 升序分页。
    index("invitations_invitee_pending_idx").on(
      table.inviteeIdentityType,
      table.normalizedValue,
      table.expiresAt,
      table.id,
    ),
    // 发出的待处理邀请：按项目过滤 + expires_at 升序分页，同时覆盖 project_id 外键。
    index("invitations_project_pending_idx").on(table.projectId, table.expiresAt, table.id),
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
    // 分支列表按项目过滤 + created_at 倒序、id 倒序分页。
    index("branches_project_created_idx").on(table.projectId, table.createdAt, table.id),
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
    // 按来源取全量有序已由 source_position_uq 最左前缀覆盖，不再单建同列 index 冗余。
    index("paragraph_versions_paragraph_idx").on(
      table.paragraphId,
      table.sourceType,
      table.sourceId,
    ),
    // 项目内搜索 ILIKE '%q%' 走 pg_trgm GIN 索引，避免全表扫描。
    index("paragraph_versions_content_trgm_idx").using("gin", sql`${table.content} gin_trgm_ops`),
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
