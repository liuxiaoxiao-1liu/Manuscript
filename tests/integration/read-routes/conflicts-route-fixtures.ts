/**
 * 冲突面板双视图读路由集成测试夹具与清理助手。
 */
import { and, eq } from "drizzle-orm";

import type { DatabaseHandle } from "@db/client";
import { mainRevisions, mergeRequestCollaborators, projects, users } from "@db/schema";
import {
  APPROVED_CONFLICTED,
  APPROVED_PENDING_MERGE,
  AUTHOR_ROLE,
  type MrStatus,
} from "@server/repositories";
import type { Database } from "@server/repositories";

import { GET as getConflictRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/conflicts/route";
import {
  activeEntry,
  addProjectMember,
  allocateParagraphs,
  seedBranchCommit,
  seedMainRevision,
  seedMergeMr,
  seedMergeScenario,
  snapshotOf,
} from "../commands-merge/support";
import { getRequest } from "./support";

export const BASE_TIME = new Date("2026-01-01T00:00:00.000Z");
export const REV1_TIME = new Date("2026-01-01T23:59:00.000Z");
export const REV2_TIME = new Date("2026-01-02T00:01:00.000Z");
export const atSeconds = (offset: number): Date => new Date(BASE_TIME.getTime() + offset * 1000);

export const OWNER_KEYS = [
  "competing_mr_ids",
  "conflict_segments",
  "main_history",
  "other_conflicts",
  "queue_position",
  "resubmit_action",
  "scope",
  "segment_owners",
];
export const AUTHOR_KEYS = ["conflict_segments", "main_history", "resubmit_action"];
export const COMPETING_KEYS = [
  "competing_mr_ids",
  "queue_position",
  "other_conflicts",
  "segment_owners",
];

export interface ConflictScenario {
  readonly prefix: string;
  readonly projectId: string;
  readonly slug: string;
  readonly ownerId: string;
  readonly owner2Id: string;
  readonly authorId: string;
  readonly reviewerId: string;
  readonly outsiderId: string;
  readonly collaboratorId: string;
  readonly removedCollaboratorId: string;
  readonly mrId: string;
  readonly pendingMrId: string;
  readonly ownerAuthoredMrId: string;
  readonly p0: string;
}

export async function seedConflictScenario(
  db: Database,
  prefix: string,
  options: { readonly archived?: boolean } = {},
): Promise<ConflictScenario> {
  const core = await seedMergeScenario(db, prefix);
  const { projectId, branchId, ownerId, authorId, reviewerId } = core;
  const collaboratorId = `${prefix}-user-collab`;
  const removedCollaboratorId = `${prefix}-user-removed-collab`;
  await db.insert(users).values(
    [collaboratorId, removedCollaboratorId].map((id) => ({
      id,
      emailNormalized: `${id}@example.test`,
      passwordHash: "argon2id$test",
      displayName: id,
      emailVerifiedAt: BASE_TIME,
    })),
  );
  await addProjectMember(db, projectId, collaboratorId, AUTHOR_ROLE);
  await addProjectMember(db, projectId, removedCollaboratorId, AUTHOR_ROLE);
  if (options.archived === true) {
    await db
      .update(projects)
      .set({ archivedAt: atSeconds(50) })
      .where(eq(projects.id, projectId));
  }

  const [p0, p1, p2] = await allocateParagraphs(db, projectId, 3);
  if (p0 === undefined || p1 === undefined || p2 === undefined) {
    throw new Error("段落 ID 分配失败");
  }
  const baseToken = `${prefix}-token-1`;
  const currentToken = `${prefix}-token-2`;
  const commitId = `${prefix}-commit-1`;
  const baseSnap = snapshotOf([
    activeEntry(p0, 0, "b0"),
    activeEntry(p1, 1, "b1"),
    activeEntry(p2, 2, "b2"),
  ]);
  const headSnap = snapshotOf([
    activeEntry(p0, 0, "h0"),
    activeEntry(p1, 1, "b1"),
    activeEntry(p2, 2, "b2"),
  ]);
  const currentSnap = snapshotOf([
    activeEntry(p0, 0, "m0"),
    activeEntry(p1, 1, "b1"),
    activeEntry(p2, 2, "m2"),
  ]);
  await seedMainRevision(db, { projectId, seq: 1, token: baseToken, snapshot: baseSnap });
  await seedBranchCommit(db, { projectId, branchId, commitId, seq: 1, snapshot: headSnap });
  await seedMainRevision(db, { projectId, seq: 2, token: currentToken, snapshot: currentSnap });
  const setRevDate = (seq: number, createdAt: Date) =>
    db
      .update(mainRevisions)
      .set({ createdAt })
      .where(and(eq(mainRevisions.projectId, projectId), eq(mainRevisions.seq, seq)));
  await setRevDate(1, REV1_TIME);
  await setRevDate(2, REV2_TIME);

  const mrId = `${prefix}-mr`;
  const pendingMrId = `${prefix}-mr-pending`;
  const ownerAuthoredMrId = `${prefix}-mr-owner`;
  const mrRow = (id: string, status: MrStatus, mrAuthorId: string) => ({
    id,
    projectId,
    authorId: mrAuthorId,
    branchId,
    status,
    roundNumber: 1,
    assigneeId: reviewerId,
    approvedBaseToken: baseToken,
    baseRevisionInternal: "1",
    headRevisionInternal: commitId,
  });
  await seedMergeMr(db, mrRow(mrId, APPROVED_CONFLICTED, authorId));
  await seedMergeMr(db, mrRow(pendingMrId, APPROVED_PENDING_MERGE, authorId));
  await seedMergeMr(db, mrRow(ownerAuthoredMrId, APPROVED_CONFLICTED, ownerId));
  await db.insert(mergeRequestCollaborators).values([
    { mrId, userId: collaboratorId, createdAt: atSeconds(32) },
    { mrId, userId: removedCollaboratorId, createdAt: atSeconds(33) },
  ]);

  return {
    prefix,
    projectId,
    slug: core.slug,
    ownerId,
    owner2Id: core.owner2Id,
    authorId,
    reviewerId,
    outsiderId: core.outsiderId,
    collaboratorId,
    removedCollaboratorId,
    mrId,
    pendingMrId,
    ownerAuthoredMrId,
    p0,
  };
}

// paragraph_versions 的不可变触发器会拒绝 DELETE，清理时必须在同一连接上短暂停用；与内容 / 分支测试共用同一把锁。
const CLEANUP_TARGETS =
  "sessions:user_id,merge_idempotency:mr_id,merge_request_rounds:mr_id," +
  "merge_request_collaborators:mr_id,notification_outbox:op_id,notifications:project_id," +
  "merge_requests:id,paragraph_versions:project_id,paragraphs:project_id," +
  "main_revisions:project_id,branch_commits:branch_id,branches:project_id," +
  "member_removal_events:project_id,project_members:project_id,projects:id,users:id";

export async function cleanupConflictPrefix(handle: DatabaseHandle, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  const client = await handle.pool.connect();
  try {
    await client.query(`alter table "public"."paragraph_versions" disable trigger user`);
    try {
      for (const target of CLEANUP_TARGETS.split(",")) {
        const [table, column] = target.split(":");
        await client.query(`delete from "public"."${table}" where "${column}" like $1`, [pattern]);
      }
    } finally {
      await client.query(`alter table "public"."paragraph_versions" enable trigger user`);
    }
  } finally {
    client.release();
  }
}

export function conflictRequest(input: {
  readonly cookie: string | undefined;
  readonly slug: string;
  readonly mrId: string;
  readonly rid: string;
}): Promise<Response> {
  const path = `/api/projects/${encodeURIComponent(input.slug)}/merge-requests/${encodeURIComponent(
    input.mrId,
  )}/conflicts`;
  return getConflictRoute(getRequest(path, input.rid, input.cookie), {
    params: Promise.resolve({ slug: input.slug, mrId: input.mrId }),
  });
}
