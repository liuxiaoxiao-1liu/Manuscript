/**
 * 通知列表的可见集合 SQL 下推（02 §6 事件级失效谓词、02 §10「通知读取时重算权限」、
 * 01 §5.2「成员关系解除后整体隐藏且不恢复」）。
 *
 * 三件事必须在同一条 WHERE 里完成，顺序不能变成「先分页再过滤」：
 * 1. 身份归属：只取本人通知；
 * 2. 成员关系：项目类通知要求当前仍是该项目有效成员；账号级通知（`project_id` 为空）不受影响；
 * 3. 事件级失效：按 02 §6 的失效条件逐事件判定，`permanent = true` 不参与重算。
 */
import { and, count, desc, eq, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";

import {
  invitations,
  memberRemovalEvents,
  mergeRequestCollaborators,
  mergeRequests,
  notifications,
  projectMembers,
  projects,
} from "@db/schema";
import { Event, PERMANENT_EVENTS, Status, TERMINAL_STATUSES } from "@server/domain";
import type { CursorPayload } from "@server/http";
import type { Executor, NotificationRow } from "@server/repositories";

const RESOURCE_MERGE_REQUEST = "merge_request";
const RESOURCE_INVITATION = "invitation";

export interface NotificationPageRow extends NotificationRow {
  readonly projectSlug: string | null;
  readonly sortKey: string;
}

/** 01 §7：对外寻址项目只用 slug；通过 join 一次取回，避免逐条查询（07 §8.2）。 */
const projectJoined = sql`${projects.id} = ${notifications.projectId}`;

const NOTIFICATION_SORT_KEY = sql<string>`to_char(${notifications.occurredAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const notificationPageColumns = {
  id: notifications.id,
  userId: notifications.userId,
  projectId: notifications.projectId,
  eventType: notifications.eventType,
  resourceType: notifications.resourceType,
  resourceId: notifications.resourceId,
  occurredAt: notifications.occurredAt,
  read: notifications.read,
  permanent: notifications.permanent,
  projectSlug: projects.slug,
  sortKey: NOTIFICATION_SORT_KEY,
} as const;

function allOf(...parts: readonly (SQL | undefined)[]): SQL {
  const condition = and(...parts);
  if (condition === undefined) {
    throw new TypeError("条件组合不能为空：本模块不接受空谓词");
  }
  return condition;
}

function someOf(...parts: readonly (SQL | undefined)[]): SQL {
  const condition = or(...parts);
  if (condition === undefined) {
    throw new TypeError("条件组合不能为空：本模块不接受空谓词");
  }
  return condition;
}

const mergeRequestJoined = sql`${notifications.resourceType} = ${RESOURCE_MERGE_REQUEST} and ${mergeRequests.id} = ${notifications.resourceId}`;
const invitationJoined = sql`${notifications.resourceType} = ${RESOURCE_INVITATION} and ${invitations.id} = ${notifications.resourceId}`;
const mergeRequestPresent = sql`${mergeRequests.id} is not null`;

const collaborationExists = sql`exists (
  select 1 from ${mergeRequestCollaborators}
  where ${mergeRequestCollaborators.mrId} = ${notifications.resourceId}
    and ${mergeRequestCollaborators.userId} = ${notifications.userId}
)`;

const membershipPresent = sql`exists (
  select 1 from ${projectMembers}
  where ${projectMembers.projectId} = ${notifications.projectId}
    and ${projectMembers.userId} = ${notifications.userId}
    and ${projectMembers.removedAt} is null
)`;

/** 02 §10：项目类通知还须不早于最近一次成员关系解除时刻，重新加入不恢复历史条目。 */
const membershipNotSevered = sql`not exists (
  select 1 from ${projectMembers}
  where ${projectMembers.projectId} = ${notifications.projectId}
    and ${projectMembers.userId} = ${notifications.userId}
    and ${projectMembers.removedAt} is not null
    and ${projectMembers.removedAt} > ${notifications.occurredAt}
)`;

/**
 * 02 §10：解除事件表独立保留每次 removed_at，重新加入清空 project_member.removed_at
 * 后历史项目类通知仍按事件时刻隐藏；与 project_member 谓词取并集，既有行为不回退。
 */
const membershipNotSeveredByRemovalEvent = sql`not exists (
  select 1 from ${memberRemovalEvents}
  where ${memberRemovalEvents.projectId} = ${notifications.projectId}
    and ${memberRemovalEvents.userId} = ${notifications.userId}
    and ${memberRemovalEvents.removedAt} > ${notifications.occurredAt}
)`;

/** 01 §5.2：账号级通知（`project_id` 为空）不受成员关系影响；项目类通知要求关系仍有效。 */
const membershipVisible = or(
  isNull(notifications.projectId),
  allOf(membershipPresent, membershipNotSevered, membershipNotSeveredByRemovalEvent),
);

/** 02 §6 `mr_created` / `assignment_rejected` / `changes_requested`：MR 进入终态即失效。 */
function terminalBoundGroup(): SQL {
  return allOf(
    inArray(notifications.eventType, [
      Event.MrCreated,
      Event.AssignmentRejected,
      Event.ChangesRequested,
    ]),
    mergeRequestPresent,
    notInArray(mergeRequests.status, [...TERMINAL_STATUSES]),
  );
}

/** 02 §6 `reviewer_assigned` / `resubmitted`：撤销、改派、拒绝、审稿人被移除都会清 `assignee_id`。 */
function assigneeBoundGroup(userId: string): SQL {
  return allOf(
    inArray(notifications.eventType, [Event.ReviewerAssigned, Event.Resubmitted]),
    mergeRequestPresent,
    eq(mergeRequests.assigneeId, userId),
  );
}

/**
 * 02 §6 `approved`：只按 T9 / T16 / T18 语义判定。T9 / T16 回到待我审，
 * T18 退回待指派；closed（T12 / T13 / T17）与 merged 不使通过失效。
 */
function approvalGroup(): SQL {
  return allOf(
    eq(notifications.eventType, Event.Approved),
    mergeRequestPresent,
    inArray(mergeRequests.status, [
      Status.ApprovedPendingMerge,
      Status.ApprovedConflicted,
      Status.Merged,
      Status.Closed,
    ]),
  );
}

/** 02 §6 `conflict_detected`：冲突解除（T9）或审稿人被移除（T18）即失效。 */
function conflictGroup(): SQL {
  return allOf(
    eq(notifications.eventType, Event.ConflictDetected),
    eq(mergeRequests.status, Status.ApprovedConflicted),
    sql`${mergeRequests.assigneeId} is not null`,
  );
}

function invitationGroup(now: Date): SQL {
  return allOf(
    eq(notifications.eventType, Event.InvitationSent),
    sql`${invitations.id} is not null`,
    isNull(invitations.usedAt),
    isNull(invitations.revokedAt),
    sql`${invitations.expiresAt} > ${now}`,
  );
}

/**
 * 02 §6：`collaborator_added` 失效于协作关系解除；`collaborator_removed` 失效于
 * 协作关系重建（被移出项目的整体隐藏由 02 §10 的成员关系谓词覆盖）。
 */
function collaborationGroup(): SQL {
  return someOf(
    allOf(eq(notifications.eventType, Event.CollaboratorAdded), collaborationExists),
    allOf(
      eq(notifications.eventType, Event.CollaboratorRemoved),
      sql`not (${collaborationExists})`,
    ),
  );
}

function eventVisibleCondition(userId: string, now: Date): SQL {
  return someOf(
    inArray(notifications.eventType, [...PERMANENT_EVENTS]),
    terminalBoundGroup(),
    assigneeBoundGroup(userId),
    approvalGroup(),
    conflictGroup(),
    invitationGroup(now),
    collaborationGroup(),
  );
}

export interface NotificationWhereInput {
  readonly userId: string;
  readonly now: Date;
}

function baseWhere(input: NotificationWhereInput): SQL {
  return allOf(
    eq(notifications.userId, input.userId),
    membershipVisible,
    eventVisibleCondition(input.userId, input.now),
  );
}

function cursorCondition(cursor: CursorPayload): SQL {
  return sql`(${notifications.occurredAt}, ${notifications.id}) < (${cursor.sortKey}::timestamptz, ${cursor.id}::text)`;
}

export interface NotificationPageInput extends NotificationWhereInput {
  readonly cursor: CursorPayload | null;
  readonly limit: number;
}

export interface NotificationPage {
  readonly rows: NotificationPageRow[];
  readonly hasMore: boolean;
}

export async function listVisibleNotificationPage(
  executor: Executor,
  input: NotificationPageInput,
): Promise<NotificationPage> {
  const rows = await executor
    .select(notificationPageColumns)
    .from(notifications)
    .leftJoin(projects, projectJoined)
    .leftJoin(mergeRequests, mergeRequestJoined)
    .leftJoin(invitations, invitationJoined)
    .where(
      allOf(baseWhere(input), input.cursor === null ? undefined : cursorCondition(input.cursor)),
    )
    .orderBy(desc(notifications.occurredAt), desc(notifications.id))
    .limit(input.limit + 1);

  return { rows: rows.slice(0, input.limit), hasMore: rows.length > input.limit };
}

function countQuery(executor: Executor, input: NotificationWhereInput, extra?: SQL) {
  return executor
    .select({ total: count() })
    .from(notifications)
    .leftJoin(mergeRequests, mergeRequestJoined)
    .leftJoin(invitations, invitationJoined)
    .where(allOf(baseWhere(input), extra));
}

/** `total` 与列表同源：同一组谓词，只是不分页（02 §10）。 */
export async function countVisibleNotifications(
  executor: Executor,
  input: NotificationWhereInput,
): Promise<number> {
  const rows = await countQuery(executor, input);
  return rows[0]?.total ?? 0;
}

/** 03 §7：`unread_count` 与列表同源，取可见且未读的基数，不在调用方累加。 */
export async function countVisibleUnreadNotifications(
  executor: Executor,
  input: NotificationWhereInput,
): Promise<number> {
  const rows = await countQuery(executor, input, eq(notifications.read, false));
  return rows[0]?.total ?? 0;
}
