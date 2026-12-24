import { index, integer, pgEnum, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

import {
  CLOSE_REASON,
  EVENT_TYPE,
  INVITE_ROLE,
  MR_STATUS,
  PROJECT_ROLE,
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

export const timestamps = {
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
