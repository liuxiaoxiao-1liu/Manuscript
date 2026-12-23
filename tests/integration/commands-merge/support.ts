/**
 * 合并链路集成测试夹具：自建数据、唯一前缀、可清理（07 §10）。
 *
 * 清理 paragraph_versions 需要短暂停用不可变触发器，与内容测试共用同一把 advisory lock。
 */
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import { createDatabase, type DatabaseHandle } from "@db/client";
import type { CloseReason, MrStatus, ProjectRole } from "@contracts/enums";
import {
  branchCommits,
  branches,
  mainRevisions,
  mergeRequestRounds,
  mergeRequests,
  projectMembers,
  projects,
  users,
} from "@db/schema";
import {
  EMPTY_CONTENT_HASH,
  aggregateContentHash,
  computeContentHash,
} from "@server/domain/content-snapshot";
import type { ContentSnapshot, ParagraphSnapshotEntry } from "@server/domain/content-snapshot";
import type { Database } from "@server/repositories";
import {
  AUTHOR_ROLE,
  BRANCH_COMMIT_SOURCE,
  MAIN_REVISION_SOURCE,
  OWNER_ROLE,
  REVIEWER_ROLE,
  allocateParagraphIds,
  insertSnapshot,
} from "@server/repositories";

export * from "./support-queries";

export const TEST_NOW = new Date("2026-01-02T03:04:05.000Z");

export function createMergePrefix(label: string): string {
  return `it-cmd-merge-${label}-${randomUUID()}`;
}

export function connectMergeDatabase(url: string): DatabaseHandle {
  return createDatabase(url, 4);
}

const CONTENT_SERIALIZATION_KEY = 20261216;

export async function acquireContentSerializationLock(
  handle: DatabaseHandle,
): Promise<() => Promise<void>> {
  const client = await handle.pool.connect();
  await client.query("select pg_advisory_lock($1)", [CONTENT_SERIALIZATION_KEY]);
  return async () => {
    try {
      await client.query("select pg_advisory_unlock($1)", [CONTENT_SERIALIZATION_KEY]);
    } finally {
      client.release();
    }
  };
}

export interface MergeScenario {
  readonly prefix: string;
  readonly projectId: string;
  readonly slug: string;
  readonly initialMainToken: string;
  readonly ownerId: string;
  readonly owner2Id: string;
  readonly authorId: string;
  readonly reviewerId: string;
  readonly outsiderId: string;
  readonly branchId: string;
  readonly ownerBranchId: string;
}

export interface SeedMergeScenarioOptions {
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

async function seedScenarioMembers(
  db: Database,
  projectId: string,
  ids: { readonly ownerId: string; readonly authorId: string; readonly reviewerId: string },
  solo: boolean,
): Promise<void> {
  const memberships: { userId: string; role: ProjectRole }[] = solo
    ? [{ userId: ids.ownerId, role: OWNER_ROLE }]
    : [
        { userId: ids.ownerId, role: OWNER_ROLE },
        { userId: ids.authorId, role: AUTHOR_ROLE },
        { userId: ids.reviewerId, role: REVIEWER_ROLE },
      ];
  for (const member of memberships) {
    await db.insert(projectMembers).values({
      projectId,
      userId: member.userId,
      role: member.role,
    });
  }
}

async function seedScenarioBranches(
  db: Database,
  projectId: string,
  prefix: string,
  ownerId: string,
  authorId: string,
  solo: boolean,
): Promise<{ readonly branchId: string; readonly ownerBranchId: string }> {
  const branchId = `${prefix}-branch`;
  const ownerBranchId = solo ? branchId : `${prefix}-owner-branch`;
  const branchRows = solo
    ? [{ id: branchId, ownerId }]
    : [
        { id: branchId, ownerId: authorId },
        { id: ownerBranchId, ownerId },
      ];
  for (const branch of branchRows) {
    await db.insert(branches).values({
      id: branch.id,
      projectId,
      ownerId: branch.ownerId,
      name: `${branch.id}-name`,
    });
  }
  return { branchId, ownerBranchId };
}

export async function seedMergeScenario(
  db: Database,
  prefix: string,
  options: SeedMergeScenarioOptions = {},
): Promise<MergeScenario> {
  const projectId = `${prefix}-project`;
  const slug = `${prefix}-slug`;
  const initialMainToken = `${prefix}-token-0`;
  await db.insert(projects).values({
    id: projectId,
    slug,
    name: `${prefix} 项目`,
    intro: `${prefix} 简介`,
    mainRevisionToken: initialMainToken,
  });

  const ids = {
    ownerId: `${prefix}-user-owner`,
    owner2Id: `${prefix}-user-owner2`,
    authorId: `${prefix}-user-author`,
    reviewerId: `${prefix}-user-reviewer`,
    outsiderId: `${prefix}-user-outsider`,
  };
  for (const userId of Object.values(ids)) {
    await seedUser(db, userId);
  }
  const solo = options.solo === true;
  await seedScenarioMembers(db, projectId, ids, solo);
  const branchIds = await seedScenarioBranches(
    db,
    projectId,
    prefix,
    ids.ownerId,
    ids.authorId,
    solo,
  );
  return { prefix, projectId, slug, initialMainToken, ...ids, ...branchIds };
}

export async function addProjectMember(
  db: Database,
  projectId: string,
  userId: string,
  role: ProjectRole,
): Promise<void> {
  await db.insert(projectMembers).values({ projectId, userId, role });
}

export async function allocateParagraphs(
  db: Database,
  projectId: string,
  count: number,
): Promise<string[]> {
  return db.transaction((tx) => allocateParagraphIds(tx, { projectId, count }));
}

export function activeEntry(
  paragraphId: string,
  position: number,
  content: string,
): ParagraphSnapshotEntry {
  return {
    paragraphId,
    position,
    content,
    contentHash: computeContentHash(content),
    isTombstone: false,
  };
}

export function tombstoneEntry(paragraphId: string, position: number): ParagraphSnapshotEntry {
  return {
    paragraphId,
    position,
    content: "",
    contentHash: EMPTY_CONTENT_HASH,
    isTombstone: true,
  };
}

export function snapshotOf(entries: readonly ParagraphSnapshotEntry[]): ContentSnapshot {
  return { entries };
}

export interface SeedMainRevisionInput {
  readonly projectId: string;
  readonly seq: number;
  readonly token: string;
  readonly snapshot: ContentSnapshot;
  readonly advancePointer?: boolean;
}

export async function seedMainRevision(db: Database, input: SeedMainRevisionInput): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(mainRevisions).values({
      projectId: input.projectId,
      seq: input.seq,
      token: input.token,
      versionNo: input.seq,
    });
    await insertSnapshot(tx, {
      projectId: input.projectId,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: String(input.seq),
      snapshot: input.snapshot,
    });
    if (input.advancePointer !== false) {
      await tx
        .update(projects)
        .set({ mainRevisionSeq: input.seq, mainRevisionToken: input.token, updatedAt: TEST_NOW })
        .where(eq(projects.id, input.projectId));
    }
  });
}

export interface SeedBranchCommitInput {
  readonly projectId: string;
  readonly branchId: string;
  readonly commitId: string;
  readonly seq: number;
  readonly snapshot: ContentSnapshot;
}

export async function seedBranchCommit(db: Database, input: SeedBranchCommitInput): Promise<void> {
  await db.insert(branchCommits).values({
    id: input.commitId,
    branchId: input.branchId,
    seq: input.seq,
    contentHash: aggregateContentHash(input.snapshot),
  });
  await db.transaction((tx) =>
    insertSnapshot(tx, {
      projectId: input.projectId,
      sourceType: BRANCH_COMMIT_SOURCE,
      sourceId: input.commitId,
      snapshot: input.snapshot,
    }),
  );
}

export interface SeedMergeMrInput {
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
  readonly baseRevisionInternal?: string | null;
  readonly headRevisionInternal?: string | null;
  readonly mergeSnapshot?: Record<string, unknown> | null;
}

export async function seedMergeMr(db: Database, input: SeedMergeMrInput): Promise<void> {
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
    mergeSnapshot: input.mergeSnapshot ?? null,
  });
  await db.insert(mergeRequestRounds).values({
    id: `${input.id}-round-${roundNumber}`,
    mrId: input.id,
    roundNumber,
    baseRevisionInternal: input.baseRevisionInternal ?? null,
    headRevisionInternal: input.headRevisionInternal ?? null,
  });
}

export async function seedRoundWithGap(
  db: Database,
  input: {
    readonly id: string;
    readonly mrId: string;
    readonly roundNumber: number;
    readonly voidedByEvent?: string | null;
  },
): Promise<void> {
  await db.insert(mergeRequestRounds).values({
    id: input.id,
    mrId: input.mrId,
    roundNumber: input.roundNumber,
    voidedByEvent: input.voidedByEvent ?? null,
  });
}
