import { randomUUID } from "node:crypto";

import { count, eq, like } from "drizzle-orm";

import type { MrStatus, ProjectRole } from "@contracts/enums";
import type { Database } from "@server/repositories";
import { AUTHOR_ROLE, OWNER_ROLE, REVIEWER_ROLE, enqueueOutbox } from "@server/repositories";
import {
  branches,
  mainRevisions,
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

// 07 §10：用例自建数据并清理，用唯一前缀隔离，禁止依赖固定 ID 与预置数据。
export function createPrefix(label: string): string {
  return `it-${label}-${randomUUID()}`;
}

export interface MrFixture {
  readonly projectId: string;
  readonly slug: string;
  readonly initialMainToken: string;
  readonly ownerId: string;
  readonly authorId: string;
  readonly reviewerId: string;
  readonly branchId: string;
  readonly mrId: string;
}

async function seedUser(db: Database, id: string): Promise<string> {
  await db.insert(users).values({
    id,
    emailNormalized: `${id}@example.test`,
    passwordHash: "argon2id$test",
    displayName: id,
    emailVerifiedAt: new Date(),
  });
  return id;
}

async function seedMembership(
  db: Database,
  projectId: string,
  userId: string,
  role: ProjectRole,
): Promise<void> {
  await db.insert(projectMembers).values({ projectId, userId, role });
}

export interface SeedMrFixtureInput {
  readonly prefix: string;
  readonly status: MrStatus;
  readonly roundNumber?: number;
}

export async function seedMrFixture(db: Database, input: SeedMrFixtureInput): Promise<MrFixture> {
  const { prefix } = input;
  const projectId = `${prefix}-project`;
  const slug = `${prefix}-slug`;
  const initialMainToken = `${prefix}-token-0`;

  await db.insert(projects).values({
    id: projectId,
    slug,
    name: `${prefix} 项目`,
    mainRevisionToken: initialMainToken,
  });

  const ownerId = await seedUser(db, `${prefix}-user-owner`);
  const authorId = await seedUser(db, `${prefix}-user-author`);
  const reviewerId = await seedUser(db, `${prefix}-user-reviewer`);
  await seedMembership(db, projectId, ownerId, OWNER_ROLE);
  await seedMembership(db, projectId, authorId, AUTHOR_ROLE);
  await seedMembership(db, projectId, reviewerId, REVIEWER_ROLE);

  const branchId = `${prefix}-branch`;
  await db.insert(branches).values({
    id: branchId,
    projectId,
    ownerId: authorId,
    name: `${prefix}-branch-name`,
  });

  const mrId = `${prefix}-mr`;
  await db.insert(mergeRequests).values({
    id: mrId,
    projectId,
    authorId,
    branchId,
    status: input.status,
    roundNumber: input.roundNumber ?? 1,
    assigneeId: reviewerId,
  });

  return { projectId, slug, initialMainToken, ownerId, authorId, reviewerId, branchId, mrId };
}

export async function seedOutboxOps(
  db: Database,
  prefix: string,
  total: number,
): Promise<string[]> {
  const ops = Array.from({ length: total }, (_, index) => ({
    opId: `${prefix}-op-${index}`,
    payload: { eventType: "merged", sequence: index },
  }));
  await db.transaction(async (tx) => {
    await enqueueOutbox(tx, ops);
  });
  return ops.map((op) => op.opId);
}

export async function countOutboxRows(db: Database, prefix: string): Promise<number> {
  const rows = await db
    .select({ total: count() })
    .from(notificationOutbox)
    .where(like(notificationOutbox.opId, `${prefix}%`));
  return rows[0]?.total ?? 0;
}

export async function countNotificationsForProject(
  db: Database,
  projectId: string,
): Promise<number> {
  const rows = await db
    .select({ total: count() })
    .from(notifications)
    .where(eq(notifications.projectId, projectId));
  return rows[0]?.total ?? 0;
}

export async function countMainRevisions(db: Database, projectId: string): Promise<number> {
  const rows = await db
    .select({ total: count() })
    .from(mainRevisions)
    .where(eq(mainRevisions.projectId, projectId));
  return rows[0]?.total ?? 0;
}

// 清理顺序与 FK 依赖相反，且只用前缀匹配，避免误删其他用例或真实数据。
export async function cleanupPrefix(db: Database, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  await db.delete(mergeIdempotency).where(like(mergeIdempotency.mrId, pattern));
  await db.delete(mergeRequestRounds).where(like(mergeRequestRounds.mrId, pattern));
  await db.delete(mergeRequestCollaborators).where(like(mergeRequestCollaborators.mrId, pattern));
  await db.delete(notificationOutbox).where(like(notificationOutbox.opId, pattern));
  await db.delete(notifications).where(like(notifications.projectId, pattern));
  await db.delete(mergeRequests).where(like(mergeRequests.id, pattern));
  await db.delete(branches).where(like(branches.id, pattern));
  await db.delete(mainRevisions).where(like(mainRevisions.projectId, pattern));
  await db.delete(memberRemovalEvents).where(like(memberRemovalEvents.projectId, pattern));
  await db.delete(projectMembers).where(like(projectMembers.projectId, pattern));
  await db.delete(projects).where(like(projects.id, pattern));
  await db.delete(users).where(like(users.id, pattern));
}
