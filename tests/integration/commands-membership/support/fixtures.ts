/**
 * 成员与邀请命令集成测试造数（07 §10：自建数据、唯一前缀、用例内清理）。
 */
import { randomUUID } from "node:crypto";

import { and, eq, isNull, like, or } from "drizzle-orm";

import type { CloseReason, MrStatus, ProjectRole } from "@contracts/enums";
import {
  branches,
  comments,
  invitations,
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
import type { Database } from "@server/repositories";
import { AUTHOR_ROLE, OWNER_ROLE, REVIEWER_ROLE } from "@server/repositories";

export const BASE_TIME = new Date("2026-01-01T00:00:00.000Z");

export function atSeconds(offset: number): Date {
  return new Date(BASE_TIME.getTime() + offset * 1000);
}

export function createCommandPrefix(label: string): string {
  return `it-cmd-${label}-${randomUUID()}`;
}

export interface SeedUserOptions {
  readonly verified?: boolean;
}

export async function seedUser(
  db: Database,
  id: string,
  options: SeedUserOptions = {},
): Promise<void> {
  await db.insert(users).values({
    id,
    emailNormalized: `${id}@example.test`,
    passwordHash: "argon2id$test",
    displayName: id,
    emailVerifiedAt: options.verified === false ? null : atSeconds(0),
  });
}

export interface SeedProjectResult {
  readonly prefix: string;
  readonly projectId: string;
  readonly slug: string;
  readonly mainToken: string;
  readonly ownerId: string;
  readonly authorId: string;
  readonly reviewerId: string;
  readonly otherAuthorId: string;
  readonly outsiderId: string;
}

export interface SeedProjectOptions {
  readonly archived?: boolean;
  readonly authorVerified?: boolean;
  readonly includeAuthor?: boolean;
  readonly includeReviewer?: boolean;
  readonly includeOtherAuthor?: boolean;
}

export async function seedProject(
  db: Database,
  prefix: string,
  options: SeedProjectOptions = {},
): Promise<SeedProjectResult> {
  const projectId = `${prefix}-project`;
  const slug = `${prefix}-slug`;
  const mainToken = `${prefix}-token-0`;
  await db.insert(projects).values({
    id: projectId,
    slug,
    name: `${prefix} 项目`,
    mainRevisionToken: mainToken,
    archivedAt: options.archived === true ? atSeconds(50) : null,
  });

  const ownerId = `${prefix}-user-owner`;
  const authorId = `${prefix}-user-author`;
  const reviewerId = `${prefix}-user-reviewer`;
  const otherAuthorId = `${prefix}-user-other-author`;
  const outsiderId = `${prefix}-user-outsider`;

  await seedUser(db, ownerId);
  await seedUser(db, authorId, { verified: options.authorVerified !== false });
  await seedUser(db, reviewerId);
  await seedUser(db, otherAuthorId);
  await seedUser(db, outsiderId);

  const memberRows: {
    projectId: string;
    userId: string;
    role: ProjectRole;
    joinedAt: Date;
  }[] = [{ projectId, userId: ownerId, role: OWNER_ROLE, joinedAt: atSeconds(1) }];
  if (options.includeAuthor !== false) {
    memberRows.push({ projectId, userId: authorId, role: AUTHOR_ROLE, joinedAt: atSeconds(2) });
  }
  if (options.includeReviewer !== false) {
    memberRows.push({
      projectId,
      userId: reviewerId,
      role: REVIEWER_ROLE,
      joinedAt: atSeconds(3),
    });
  }
  if (options.includeOtherAuthor === true) {
    memberRows.push({
      projectId,
      userId: otherAuthorId,
      role: AUTHOR_ROLE,
      joinedAt: atSeconds(4),
    });
  }
  await db.insert(projectMembers).values(memberRows);

  return {
    prefix,
    projectId,
    slug,
    mainToken,
    ownerId,
    authorId,
    reviewerId,
    otherAuthorId,
    outsiderId,
  };
}

export interface SeedBranchInput {
  readonly id: string;
  readonly projectId: string;
  readonly ownerId: string;
  readonly name?: string;
}

export async function seedBranch(db: Database, input: SeedBranchInput): Promise<void> {
  await db.insert(branches).values({
    id: input.id,
    projectId: input.projectId,
    ownerId: input.ownerId,
    name: input.name ?? `${input.id}-name`,
  });
}

export interface SeedMrInput {
  readonly id: string;
  readonly projectId: string;
  readonly authorId: string;
  readonly branchId: string;
  readonly assigneeId?: string | null;
  readonly status: MrStatus;
  readonly roundNumber?: number;
  readonly closeReason?: CloseReason;
  readonly approvedBaseToken?: string | null;
  readonly wasSelfReview?: boolean;
  readonly createdAt?: Date;
}

export async function seedMr(db: Database, input: SeedMrInput): Promise<void> {
  const createdAt = input.createdAt ?? atSeconds(10);
  await db.insert(mergeRequests).values({
    id: input.id,
    projectId: input.projectId,
    authorId: input.authorId,
    assigneeId: input.assigneeId ?? null,
    branchId: input.branchId,
    status: input.status,
    roundNumber: input.roundNumber ?? 1,
    closeReason: input.closeReason ?? null,
    approvedBaseToken: input.approvedBaseToken ?? null,
    wasSelfReview: input.wasSelfReview ?? false,
    createdAt,
    updatedAt: createdAt,
  });
}

export async function seedRound(
  db: Database,
  input: { readonly id: string; readonly mrId: string; readonly roundNumber: number },
): Promise<void> {
  await db.insert(mergeRequestRounds).values({
    id: input.id,
    mrId: input.mrId,
    roundNumber: input.roundNumber,
  });
}

export async function seedCollaborator(
  db: Database,
  input: { readonly mrId: string; readonly userId: string },
): Promise<void> {
  await db.insert(mergeRequestCollaborators).values(input);
}

export async function seedComment(
  db: Database,
  input: {
    readonly id: string;
    readonly mrId: string;
    readonly authorId: string;
    readonly roundNumber: number;
    readonly body: string;
  },
): Promise<void> {
  await db.insert(comments).values(input);
}

export async function cleanupCommandPrefix(db: Database, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  await db
    .delete(notifications)
    .where(
      or(
        like(notifications.id, pattern),
        like(notifications.projectId, pattern),
        like(notifications.userId, pattern),
      ),
    );
  await db.delete(notificationOutbox).where(like(notificationOutbox.opId, pattern));
  await db.delete(invitations).where(like(invitations.projectId, pattern));
  await db.delete(comments).where(like(comments.id, pattern));
  await db.delete(mergeRequestCollaborators).where(like(mergeRequestCollaborators.mrId, pattern));
  await db.delete(mergeRequestRounds).where(like(mergeRequestRounds.mrId, pattern));
  await db.delete(mergeRequests).where(like(mergeRequests.projectId, pattern));
  await db.delete(branches).where(like(branches.projectId, pattern));
  await db.delete(memberRemovalEvents).where(like(memberRemovalEvents.projectId, pattern));
  await db.delete(projectMembers).where(like(projectMembers.projectId, pattern));
  await db.delete(projects).where(like(projects.id, pattern));
  await db.delete(users).where(like(users.id, pattern));
}

export async function countOutbox(db: Database, opId: string): Promise<number> {
  const rows = await db
    .select({ id: notificationOutbox.id })
    .from(notificationOutbox)
    .where(eq(notificationOutbox.opId, opId));
  return rows.length;
}

export async function listNotificationsByProject(db: Database, projectId: string) {
  return db.select().from(notifications).where(eq(notifications.projectId, projectId));
}

export async function listAllNotificationsForUser(db: Database, userId: string) {
  return db.select().from(notifications).where(eq(notifications.userId, userId));
}

export async function countMemberRows(
  db: Database,
  input: { readonly projectId: string; readonly userId: string },
): Promise<number> {
  const rows = await db
    .select({ role: projectMembers.role })
    .from(projectMembers)
    .where(
      and(eq(projectMembers.projectId, input.projectId), eq(projectMembers.userId, input.userId)),
    );
  return rows.length;
}

export async function findMrRow(db: Database, mrId: string) {
  const rows = await db.select().from(mergeRequests).where(eq(mergeRequests.id, mrId));
  return rows[0] ?? null;
}

export async function findInvitationRow(db: Database, invitationId: string) {
  const rows = await db.select().from(invitations).where(eq(invitations.id, invitationId));
  return rows[0] ?? null;
}

export async function listActiveRolesForUser(
  db: Database,
  input: { readonly projectId: string; readonly userId: string },
): Promise<ProjectRole[]> {
  const rows = await db
    .select({ role: projectMembers.role })
    .from(projectMembers)
    .where(
      and(
        eq(projectMembers.projectId, input.projectId),
        eq(projectMembers.userId, input.userId),
        isNull(projectMembers.removedAt),
      ),
    );
  return rows.map((row) => row.role).sort();
}

export async function expireInvitation(db: Database, invitationId: string): Promise<void> {
  await db
    .update(invitations)
    .set({ expiresAt: new Date("2020-01-01T00:00:00.000Z") })
    .where(eq(invitations.id, invitationId));
}

export async function markInvitationUsed(db: Database, invitationId: string): Promise<void> {
  await db
    .update(invitations)
    .set({ usedAt: atSeconds(5) })
    .where(eq(invitations.id, invitationId));
}
