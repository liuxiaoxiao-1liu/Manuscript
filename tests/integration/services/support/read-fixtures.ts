/**
 * 只读服务集成测试的造数（07 §10：自建、唯一前缀、可清理，禁止固定 ID）。
 *
 * 场景固定为「一个项目、七类身份、六条 MR」，覆盖：
 * 主编 / 作者 / 审稿人 / 协作者 / 他人作者 / 非成员 / 已移除成员 / 未登录。
 */
import { randomUUID } from "node:crypto";

import { like, or } from "drizzle-orm";

import type { CloseReason, MrStatus } from "@contracts/enums";
import { CLOSE_REASON, EVENT_TYPE, MR_STATUS } from "@contracts/enums";
import {
  branches,
  invitations,
  memberRemovalEvents,
  mergeIdempotency,
  mergeRequestCollaborators,
  mergeRequestRounds,
  mergeRequests,
  notificationOutbox,
  notifications,
  projectMembers,
  projects,
  users,
} from "@db/schema";
import type { Database } from "@server/repositories";
import { AUTHOR_ROLE, OWNER_ROLE, REVIEWER_ROLE } from "@server/repositories";

export const STATUS_PENDING = MR_STATUS[0];
export const STATUS_IN_REVIEW = MR_STATUS[1];
export const STATUS_APPROVED = MR_STATUS[3];
export const STATUS_MERGED = MR_STATUS[6];
export const STATUS_CLOSED = MR_STATUS[7];
export const CLOSE_SYSTEM = CLOSE_REASON[2];

export const EVENT_MR_CREATED = EVENT_TYPE[0];
export const EVENT_REVIEWER_ASSIGNED = EVENT_TYPE[1];
export const EVENT_CHANGES_REQUESTED = EVENT_TYPE[3];
export const EVENT_APPROVED = EVENT_TYPE[5];
export const EVENT_MERGED = EVENT_TYPE[7];
export const EVENT_INVITATION_SENT = EVENT_TYPE[11];
export const EVENT_MEMBER_REMOVED = EVENT_TYPE[13];
export const EVENT_COLLABORATOR_ADDED = EVENT_TYPE[15];
export const EVENT_COLLABORATOR_REMOVED = EVENT_TYPE[16];

/** 固定基准时刻：用例只依赖相对顺序，不依赖真实时间（07 §10）。 */
export const BASE_TIME = new Date("2026-01-01T00:00:00.000Z");

export function atSeconds(offset: number): Date {
  return new Date(BASE_TIME.getTime() + offset * 1000);
}

export function createServicePrefix(label: string): string {
  return `it-svc-${label}-${randomUUID()}`;
}

export interface ScenarioIds {
  readonly prefix: string;
  readonly projectId: string;
  readonly slug: string;
  readonly name: string;
  readonly intro: string;
  readonly ownerId: string;
  readonly authorId: string;
  readonly reviewerId: string;
  readonly collaboratorId: string;
  readonly otherAuthorId: string;
  readonly outsiderId: string;
  readonly removedId: string;
  readonly branchId: string;
  readonly mrMerged: string;
  readonly mrPending: string;
  readonly mrInReview: string;
  readonly mrApproved: string;
  readonly mrClosed: string;
  readonly mrOtherAuthor: string;
}

export interface ScenarioOptions {
  readonly archived?: boolean;
}

async function seedUser(db: Database, id: string): Promise<void> {
  await db.insert(users).values({
    id,
    emailNormalized: `${id}@example.test`,
    passwordHash: "argon2id$test",
    displayName: id,
    emailVerifiedAt: atSeconds(0),
  });
}

export async function seedScenario(
  db: Database,
  prefix: string,
  options: ScenarioOptions = {},
): Promise<ScenarioIds> {
  const projectId = `${prefix}-project`;
  const slug = `${prefix}-slug`;
  const name = `${prefix} 项目`;
  const intro = `${prefix} 简介`;

  await db.insert(projects).values({
    id: projectId,
    slug,
    name,
    intro,
    mainRevisionToken: `${prefix}-main-token`,
    archivedAt: options.archived === true ? atSeconds(10) : null,
  });

  const ids = {
    ownerId: `${prefix}-user-owner`,
    authorId: `${prefix}-user-author`,
    reviewerId: `${prefix}-user-reviewer`,
    collaboratorId: `${prefix}-user-collaborator`,
    otherAuthorId: `${prefix}-user-other-author`,
    outsiderId: `${prefix}-user-outsider`,
    removedId: `${prefix}-user-removed`,
  };
  for (const userId of Object.values(ids)) {
    await seedUser(db, userId);
  }

  await db.insert(projectMembers).values([
    { projectId, userId: ids.ownerId, role: OWNER_ROLE, joinedAt: atSeconds(0) },
    { projectId, userId: ids.authorId, role: AUTHOR_ROLE, joinedAt: atSeconds(1) },
    { projectId, userId: ids.reviewerId, role: REVIEWER_ROLE, joinedAt: atSeconds(2) },
    { projectId, userId: ids.collaboratorId, role: AUTHOR_ROLE, joinedAt: atSeconds(3) },
    { projectId, userId: ids.otherAuthorId, role: AUTHOR_ROLE, joinedAt: atSeconds(4) },
    {
      projectId,
      userId: ids.removedId,
      role: AUTHOR_ROLE,
      joinedAt: atSeconds(5),
      removedAt: atSeconds(20),
    },
  ]);

  const branchId = `${prefix}-branch`;
  await db.insert(branches).values({
    id: branchId,
    projectId,
    ownerId: ids.authorId,
    name: `${prefix}-branch-name`,
    createdAt: atSeconds(0),
  });

  const mrMerged = `${prefix}-mr-merged`;
  const mrPending = `${prefix}-mr-pending`;
  const mrInReview = `${prefix}-mr-inreview`;
  const mrApproved = `${prefix}-mr-approved`;
  const mrClosed = `${prefix}-mr-closed`;
  const mrOtherAuthor = `${prefix}-mr-other`;

  const rows: {
    id: string;
    authorId: string;
    assigneeId: string | null;
    status: MrStatus;
    closeReason?: CloseReason;
    createdAt: Date;
  }[] = [
    {
      id: mrMerged,
      authorId: ids.authorId,
      assigneeId: ids.reviewerId,
      status: STATUS_MERGED,
      createdAt: atSeconds(1),
    },
    {
      id: mrPending,
      authorId: ids.authorId,
      assigneeId: null,
      status: STATUS_PENDING,
      createdAt: atSeconds(2),
    },
    {
      id: mrInReview,
      authorId: ids.authorId,
      assigneeId: ids.reviewerId,
      status: STATUS_IN_REVIEW,
      createdAt: atSeconds(3),
    },
    {
      id: mrApproved,
      authorId: ids.authorId,
      assigneeId: ids.reviewerId,
      status: STATUS_APPROVED,
      createdAt: atSeconds(4),
    },
    {
      id: mrClosed,
      authorId: ids.authorId,
      assigneeId: null,
      status: STATUS_CLOSED,
      closeReason: CLOSE_SYSTEM,
      createdAt: atSeconds(5),
    },
    {
      id: mrOtherAuthor,
      authorId: ids.otherAuthorId,
      assigneeId: null,
      status: STATUS_PENDING,
      createdAt: atSeconds(6),
    },
  ];

  for (const row of rows) {
    await db.insert(mergeRequests).values({
      id: row.id,
      projectId,
      authorId: row.authorId,
      assigneeId: row.assigneeId,
      branchId,
      status: row.status,
      roundNumber: 1,
      closeReason: row.closeReason ?? null,
      approvedBaseToken: row.status === STATUS_APPROVED ? `${prefix}-main-token` : null,
      createdAt: row.createdAt,
      updatedAt: row.createdAt,
    });
  }

  // 协作者关系只挂在 mr-inreview 上：用于验证 collaborator 身份的可见集合与 viewer_relation。
  await db.insert(mergeRequestCollaborators).values({
    mrId: mrInReview,
    userId: ids.collaboratorId,
    createdAt: atSeconds(7),
  });

  return {
    prefix,
    projectId,
    slug,
    name,
    intro,
    ...ids,
    branchId,
    mrMerged,
    mrPending,
    mrInReview,
    mrApproved,
    mrClosed,
    mrOtherAuthor,
  };
}

/** 01 §3 单人特例：成员数为 1 的项目，「我的项目」里角色应为 OWNER + AUTHOR。 */
export async function seedSoloProject(
  db: Database,
  prefix: string,
): Promise<{ readonly projectId: string; readonly slug: string; readonly userId: string }> {
  const projectId = `${prefix}-project`;
  const slug = `${prefix}-slug`;
  const userId = `${prefix}-user-solo`;
  await db.insert(projects).values({
    id: projectId,
    slug,
    name: `${prefix} 单人项目`,
    mainRevisionToken: `${prefix}-main-token`,
  });
  await seedUser(db, userId);
  await db.insert(projectMembers).values({ projectId, userId, role: OWNER_ROLE });
  return { projectId, slug, userId };
}

export interface NotificationSeed {
  readonly id: string;
  readonly userId: string;
  readonly projectId: string | null;
  readonly eventType: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly occurredAt: Date;
  readonly read: boolean;
  readonly permanent: boolean;
}

export async function seedNotificationRows(
  db: Database,
  rows: readonly NotificationSeed[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  await db.insert(notifications).values(
    rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      projectId: row.projectId,
      eventType: row.eventType as typeof notifications.$inferInsert.eventType,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      occurredAt: row.occurredAt,
      read: row.read,
      permanent: row.permanent,
    })),
  );
}

export async function seedInvitation(
  db: Database,
  input: {
    readonly id: string;
    readonly projectId: string;
    readonly expiresAt: Date;
    readonly usedAt?: Date | null;
    readonly revokedAt?: Date | null;
  },
): Promise<string> {
  await db.insert(invitations).values({
    id: input.id,
    projectId: input.projectId,
    tokenHash: `${input.id}-hash`,
    inviteeIdentityType: "email",
    normalizedValue: `${input.id}@example.test`,
    role: AUTHOR_ROLE,
    expiresAt: input.expiresAt,
    usedAt: input.usedAt ?? null,
    revokedAt: input.revokedAt ?? null,
  });
  return input.id;
}

/** 清理顺序与 FK 依赖相反，只用唯一前缀匹配，避免误删其他用例或真实数据。 */
export async function cleanupServicePrefix(db: Database, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  await db.delete(mergeIdempotency).where(like(mergeIdempotency.mrId, pattern));
  await db.delete(mergeRequestRounds).where(like(mergeRequestRounds.mrId, pattern));
  await db.delete(mergeRequestCollaborators).where(like(mergeRequestCollaborators.mrId, pattern));
  await db.delete(notificationOutbox).where(like(notificationOutbox.opId, pattern));
  await db
    .delete(notifications)
    .where(or(like(notifications.id, pattern), like(notifications.projectId, pattern)));
  await db.delete(invitations).where(like(invitations.id, pattern));
  await db.delete(memberRemovalEvents).where(like(memberRemovalEvents.projectId, pattern));
  await db.delete(mergeRequests).where(like(mergeRequests.id, pattern));
  await db.delete(branches).where(like(branches.id, pattern));
  await db.delete(projectMembers).where(like(projectMembers.projectId, pattern));
  await db.delete(projects).where(like(projects.id, pattern));
  await db.delete(users).where(like(users.id, pattern));
}
