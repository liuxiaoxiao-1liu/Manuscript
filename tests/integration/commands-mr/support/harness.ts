/**
 * MR 命令服务集成测试夹具：自建数据、唯一前缀、可清理（07 §10）。
 */
import { randomUUID } from "node:crypto";

import { and, asc, eq, isNull, like, or } from "drizzle-orm";

import type { CloseReason, EventType, ProjectRole } from "@contracts/enums";
import { MR_STATUS } from "@contracts/enums";
import {
  branches,
  memberRemovalEvents,
  mergeRequestCollaborators,
  mergeRequestRounds,
  mergeRequests,
  notificationOutbox,
  notifications,
  projectMembers,
  projects,
  users,
} from "@db/schema";
import type { MrSnapshot, ProjectSnapshot } from "@server/domain";
import { HttpBoundaryError } from "@server/http";
import type { Database, MergeRequestRow, NotificationRow } from "@server/repositories";
import {
  AUTHOR_ROLE,
  OWNER_ROLE,
  REVIEWER_ROLE,
  getMr,
  listCollaboratorIds,
  listMrsInStatuses,
} from "@server/repositories";
import type { MrCommandDeps, NotificationPublisher } from "@server/services/commands/mr";
import { buildProjectSnapshot, toMrSnapshots } from "@server/services/read-store";
import type { MrStatus } from "@contracts/enums";
import { listNotifications } from "@server/services";

export const TEST_NOW = new Date("2026-01-02T03:04:05.000Z");
export const LIST_NOW = new Date("2026-01-02T03:05:05.000Z");
export const TEST_SECRET = "commands-mr-integration-secret-at-least-32-chars";

export function createPrefix(label: string): string {
  return `it-cmd-mr-${label}-${randomUUID()}`;
}

export function makeDeps(
  db: Database,
  override?: { readonly publish?: NotificationPublisher },
): MrCommandDeps {
  return override?.publish === undefined
    ? { db, now: TEST_NOW }
    : { db, now: TEST_NOW, publish: override.publish };
}

export interface CommandScenario {
  readonly prefix: string;
  readonly projectId: string;
  readonly slug: string;
  readonly initialMainToken: string;
  readonly ownerId: string;
  readonly authorId: string;
  readonly reviewerId: string;
  readonly reviewer2Id: string;
  readonly authorPeerId: string;
  readonly authorPeer2Id: string;
  readonly authorPeer3Id: string;
  readonly authorPeer4Id: string;
  readonly outsiderId: string;
  readonly branchId: string;
  readonly ownerBranchId: string;
}

export interface SeedScenarioOptions {
  readonly archived?: boolean;
  readonly solo?: boolean;
}

async function seedUser(db: Database, id: string): Promise<void> {
  await db.insert(users).values({
    id,
    emailNormalized: `${id}@example.test`,
    passwordHash: "argon2id$test",
    displayName: id,
    emailVerifiedAt: TEST_NOW,
  });
}

export async function seedScenario(
  db: Database,
  prefix: string,
  options: SeedScenarioOptions = {},
): Promise<CommandScenario> {
  const projectId = `${prefix}-project`;
  const slug = `${prefix}-slug`;
  const initialMainToken = `${prefix}-token-0`;
  await db.insert(projects).values({
    id: projectId,
    slug,
    name: `${prefix} 项目`,
    intro: `${prefix} 简介`,
    mainRevisionToken: initialMainToken,
    archivedAt: options.archived === true ? TEST_NOW : null,
  });

  const ids = {
    ownerId: `${prefix}-user-owner`,
    authorId: `${prefix}-user-author`,
    reviewerId: `${prefix}-user-reviewer`,
    reviewer2Id: `${prefix}-user-reviewer2`,
    authorPeerId: `${prefix}-user-peer1`,
    authorPeer2Id: `${prefix}-user-peer2`,
    authorPeer3Id: `${prefix}-user-peer3`,
    authorPeer4Id: `${prefix}-user-peer4`,
    outsiderId: `${prefix}-user-outsider`,
  };
  for (const userId of Object.values(ids)) {
    await seedUser(db, userId);
  }

  const memberships: { userId: string; role: ProjectRole }[] =
    options.solo === true
      ? [{ userId: ids.ownerId, role: OWNER_ROLE }]
      : [
          { userId: ids.ownerId, role: OWNER_ROLE },
          { userId: ids.authorId, role: AUTHOR_ROLE },
          { userId: ids.reviewerId, role: REVIEWER_ROLE },
          { userId: ids.reviewer2Id, role: REVIEWER_ROLE },
          { userId: ids.authorPeerId, role: AUTHOR_ROLE },
          { userId: ids.authorPeer2Id, role: AUTHOR_ROLE },
          { userId: ids.authorPeer3Id, role: AUTHOR_ROLE },
          { userId: ids.authorPeer4Id, role: AUTHOR_ROLE },
        ];
  for (const member of memberships) {
    await db.insert(projectMembers).values({
      projectId,
      userId: member.userId,
      role: member.role,
    });
  }

  const branchId = `${prefix}-branch`;
  const ownerBranchId = options.solo === true ? branchId : `${prefix}-owner-branch`;
  const branchRows: { id: string; ownerId: string }[] =
    options.solo === true
      ? [{ id: branchId, ownerId: ids.ownerId }]
      : [
          { id: branchId, ownerId: ids.authorId },
          { id: ownerBranchId, ownerId: ids.ownerId },
        ];
  for (const branch of branchRows) {
    await db.insert(branches).values({
      id: branch.id,
      projectId,
      ownerId: branch.ownerId,
      name: `${branch.id}-name`,
    });
  }

  return {
    prefix,
    projectId,
    slug,
    initialMainToken,
    ...ids,
    branchId,
    ownerBranchId,
  };
}

export interface SeedMrInput {
  readonly id: string;
  readonly projectId: string;
  readonly authorId: string;
  readonly branchId: string;
  readonly status: MrStatus;
  readonly roundNumber?: number;
  readonly assigneeId?: string | null;
  readonly approvedBaseToken?: string | null;
  readonly wasSelfReview?: boolean;
  readonly closeReason?: CloseReason;
  readonly collaboratorIds?: readonly string[];
  readonly createRound?: boolean;
}

export async function seedMr(db: Database, input: SeedMrInput): Promise<string> {
  const roundNumber = input.roundNumber ?? 1;
  await db.insert(mergeRequests).values({
    id: input.id,
    projectId: input.projectId,
    authorId: input.authorId,
    branchId: input.branchId,
    status: input.status,
    roundNumber,
    assigneeId: input.assigneeId ?? null,
    approvedBaseToken: input.approvedBaseToken ?? null,
    wasSelfReview: input.wasSelfReview ?? false,
    closeReason: input.closeReason ?? null,
  });
  if (input.collaboratorIds !== undefined) {
    for (const userId of input.collaboratorIds) {
      await db.insert(mergeRequestCollaborators).values({ mrId: input.id, userId });
    }
  }
  if (input.createRound !== false) {
    await db.insert(mergeRequestRounds).values({
      id: `${input.id}-round-${roundNumber}`,
      mrId: input.id,
      roundNumber,
    });
  }
  return input.id;
}

export async function seedNotificationRow(
  db: Database,
  input: {
    readonly id: string;
    readonly userId: string;
    readonly projectId: string;
    readonly eventType: EventType;
    readonly resourceId: string;
    readonly permanent?: boolean;
  },
): Promise<void> {
  await db.insert(notifications).values({
    id: input.id,
    userId: input.userId,
    projectId: input.projectId,
    eventType: input.eventType,
    resourceType: "merge_request",
    resourceId: input.resourceId,
    occurredAt: TEST_NOW,
    read: false,
    permanent: input.permanent ?? false,
  });
}

export async function mrRow(db: Database, mrId: string): Promise<MergeRequestRow | null> {
  return getMr(db, mrId);
}

export async function collaboratorIdsOf(db: Database, mrId: string): Promise<string[]> {
  return listCollaboratorIds(db, mrId);
}

export interface RoundSummary {
  readonly roundNumber: number;
  readonly voidedAt: Date | null;
  readonly voidedByEvent: string | null;
}

export async function roundRows(db: Database, mrId: string): Promise<RoundSummary[]> {
  return db
    .select({
      roundNumber: mergeRequestRounds.roundNumber,
      voidedAt: mergeRequestRounds.voidedAt,
      voidedByEvent: mergeRequestRounds.voidedByEvent,
    })
    .from(mergeRequestRounds)
    .where(eq(mergeRequestRounds.mrId, mrId))
    .orderBy(asc(mergeRequestRounds.roundNumber));
}

export async function projectNotifications(
  db: Database,
  projectId: string,
): Promise<NotificationRow[]> {
  return db
    .select({
      id: notifications.id,
      userId: notifications.userId,
      projectId: notifications.projectId,
      eventType: notifications.eventType,
      resourceType: notifications.resourceType,
      resourceId: notifications.resourceId,
      occurredAt: notifications.occurredAt,
      read: notifications.read,
      permanent: notifications.permanent,
    })
    .from(notifications)
    .where(eq(notifications.projectId, projectId));
}

export async function notificationRecipients(
  db: Database,
  projectId: string,
  eventType: EventType,
): Promise<string[]> {
  const rows = await projectNotifications(db, projectId);
  return rows
    .filter((row) => row.eventType === eventType)
    .map((row) => row.userId)
    .sort();
}

export async function projectOutboxRows(
  db: Database,
  projectId: string,
): Promise<{ readonly opId: string; readonly payload: Record<string, unknown> }[]> {
  return db
    .select({ opId: notificationOutbox.opId, payload: notificationOutbox.payload })
    .from(notificationOutbox)
    .where(like(notificationOutbox.opId, `${projectId}%`));
}

export async function outboxEventCount(
  db: Database,
  projectId: string,
  eventType: EventType,
): Promise<number> {
  const rows = await projectOutboxRows(db, projectId);
  return rows.filter((row) => row.payload.event_type === eventType).length;
}

export async function visibleEventTypes(
  db: Database,
  userId: string,
  projectId: string,
): Promise<EventType[]> {
  const result = await listNotifications(
    userId,
    {},
    { executor: db, secret: TEST_SECRET, now: LIST_NOW },
  );
  return result.items
    .filter((item) => item.project_id === projectId)
    .map((item) => item.event_type);
}

export async function loadSnapshots(
  db: Database,
  projectId: string,
): Promise<{ readonly project: ProjectSnapshot; readonly mrs: MrSnapshot[] }> {
  const projectRows = await db
    .select({
      id: projects.id,
      slug: projects.slug,
      archivedAt: projects.archivedAt,
      mainRevisionSeq: projects.mainRevisionSeq,
      mainRevisionToken: projects.mainRevisionToken,
    })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  const projectPointer = projectRows[0];
  if (projectPointer === undefined) {
    throw new Error(`项目不存在：${projectId}`);
  }
  const memberRows = await db
    .select({
      userId: projectMembers.userId,
      role: projectMembers.role,
      joinedAt: projectMembers.joinedAt,
      removedAt: projectMembers.removedAt,
    })
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), isNull(projectMembers.removedAt)));
  const mrRows = await listMrsInStatuses(db, { projectId, statuses: [...MR_STATUS] });
  return {
    project: buildProjectSnapshot(projectPointer, memberRows),
    mrs: await toMrSnapshots(db, mrRows),
  };
}

export async function rejectionCode(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof HttpBoundaryError) {
      return error.code;
    }
    throw error;
  }
  throw new Error("期望抛出 HttpBoundaryError，但调用成功返回");
}

export async function cleanupCommandPrefix(db: Database, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  await db.delete(mergeRequestRounds).where(like(mergeRequestRounds.mrId, pattern));
  await db.delete(mergeRequestCollaborators).where(like(mergeRequestCollaborators.mrId, pattern));
  await db.delete(notificationOutbox).where(like(notificationOutbox.opId, pattern));
  await db
    .delete(notifications)
    .where(or(like(notifications.id, pattern), like(notifications.projectId, pattern)));
  await db.delete(mergeRequests).where(like(mergeRequests.id, pattern));
  await db.delete(branches).where(like(branches.id, pattern));
  await db.delete(memberRemovalEvents).where(like(memberRemovalEvents.projectId, pattern));
  await db.delete(projectMembers).where(like(projectMembers.projectId, pattern));
  await db.delete(projects).where(like(projects.id, pattern));
  await db.delete(users).where(like(users.id, pattern));
}
