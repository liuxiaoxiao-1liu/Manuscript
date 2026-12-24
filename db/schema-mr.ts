import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { branches, paragraphs } from "./schema-collaboration";
import {
  closeReasonEnum,
  eventTypeEnum,
  mrStatusEnum,
  projects,
  threadStatusEnum,
  users,
} from "./schema-core";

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
    // 评论按 MR 过滤 + created_at 升序、id 升序分页；含 round_number 的组合索引服务按轮次过滤。
    index("comments_mr_created_idx").on(table.mrId, table.createdAt, table.id),
    index("comments_mr_round_created_idx").on(
      table.mrId,
      table.roundNumber,
      table.createdAt,
      table.id,
    ),
    index("comments_paragraph_idx").on(table.paragraphId),
    index("comments_author_idx").on(table.authorId),
    index("comments_thread_idx").on(table.threadId),
    // 项目内搜索评论正文 ILIKE '%q%' 走 pg_trgm GIN 索引。
    index("comments_body_trgm_idx").using("gin", sql`${table.body} gin_trgm_ops`),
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
    // 通知列表按 user_id 过滤 + occurred_at 倒序、id 倒序分页；升序索引可反向扫描满足倒序。
    index("notifications_user_occurred_idx").on(table.userId, table.occurredAt, table.id),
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
    // 02 §6：投递成功写 delivered_at 而不删行，保留 24 小时供命令幂等重放。
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    deadAt: timestamp("dead_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("notification_outbox_op_id_uq").on(table.opId),
    index("notification_outbox_pending_idx")
      .on(table.createdAt)
      .where(sql`${table.deliveredAt} is null and ${table.deadAt} is null`),
  ],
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
