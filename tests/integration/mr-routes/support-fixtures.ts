/**
 * MR 写路由集成测试共享装配：快照、MR/轮次造数、断言与清理。
 */
import { expect } from "vitest";

import { eq } from "drizzle-orm";

import type { DatabaseHandle } from "@db/client";
import {
  branchCommits,
  mainRevisions,
  mergeRequestCollaborators,
  mergeRequestRounds,
  mergeRequests,
  projects,
} from "@db/schema";
import { MR_STATUS, PROJECT_ROLE, type CloseReason, type MrStatus } from "@contracts/enums";
import {
  EMPTY_CONTENT_HASH,
  aggregateContentHash,
  computeContentHash,
} from "@server/domain/content-snapshot";
import type { ContentSnapshot, ParagraphSnapshotEntry } from "@server/domain/content-snapshot";
import type { Database } from "@server/repositories";
import {
  BRANCH_COMMIT_SOURCE,
  MAIN_REVISION_SOURCE,
  allocateParagraphIds,
  insertSnapshot,
} from "@server/repositories";

import { TEST_NOW } from "./support-runtime";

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
  readonly baseRevisionInternal?: string | null;
  readonly headRevisionInternal?: string | null;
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
  for (const userId of input.collaboratorIds ?? []) {
    await db.insert(mergeRequestCollaborators).values({ mrId: input.id, userId });
  }
  if (input.createRound !== false) {
    await db.insert(mergeRequestRounds).values({
      id: `${input.id}-round-${roundNumber}`,
      mrId: input.id,
      roundNumber,
      baseRevisionInternal: input.baseRevisionInternal ?? null,
      headRevisionInternal: input.headRevisionInternal ?? null,
    });
  }
  return input.id;
}

export async function seedRound(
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

export async function mrRow(db: Database, mrId: string) {
  const rows = await db.select().from(mergeRequests).where(eq(mergeRequests.id, mrId)).limit(1);
  return rows[0] ?? null;
}

export async function roundRows(db: Database, mrId: string) {
  return db.select().from(mergeRequestRounds).where(eq(mergeRequestRounds.mrId, mrId));
}

export async function mainRevisionRows(db: Database, projectId: string) {
  return db
    .select({ seq: mainRevisions.seq, token: mainRevisions.token })
    .from(mainRevisions)
    .where(eq(mainRevisions.projectId, projectId));
}

export async function projectPointer(db: Database, projectId: string) {
  const rows = await db
    .select({ seq: projects.mainRevisionSeq, token: projects.mainRevisionToken })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return rows[0] ?? null;
}

export async function collaboratorIds(db: Database, mrId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: mergeRequestCollaborators.userId })
    .from(mergeRequestCollaborators)
    .where(eq(mergeRequestCollaborators.mrId, mrId));
  return rows.map((row) => row.userId).sort();
}

export function expectSuccessHeaders(response: Response, requestId: string): void {
  expect(response.headers.get("X-Request-Id")).toBe(requestId);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("Set-Cookie")).toBeNull();
}

export async function readJsonRecord(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

export function sortedKeys(record: Record<string, unknown>): string[] {
  return Object.keys(record).sort();
}

export const ACTION_KEYS = [
  "assignee_id",
  "close_reason",
  "collaborator_ids",
  "mr_id",
  "project_id",
  "round_number",
  "self_review",
  "status",
  "was_self_review",
];

export const MERGE_KEYS = ["main_revision_token", "merge_snapshot", "status", "version_no"];

export interface ErrorEnvelopeOptions {
  readonly withCurrentMainRevisionToken?: boolean;
  readonly currentMainRevisionToken?: string;
  /** 01 §7：`invalid_transition` 携带的当前 MR 状态。 */
  readonly status?: string;
}

export async function expectRouteError(
  response: Response,
  status: number,
  code: string,
  requestId: string,
  options: ErrorEnvelopeOptions = {},
): Promise<Record<string, unknown>> {
  const body = (await response.json()) as { error: Record<string, unknown> };
  expect(response.status).toBe(status);
  expect(response.headers.get("X-Request-Id")).toBe(requestId);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("Set-Cookie")).toBeNull();
  expect(Object.keys(body)).toEqual(["error"]);
  const expectedKeys = ["code", "message", "requestId"];
  if (options.status !== undefined) {
    expectedKeys.push("status");
  }
  if (options.withCurrentMainRevisionToken === true) {
    expectedKeys.push("current_main_revision_token");
  }
  expect(Object.keys(body.error)).toEqual(expectedKeys);
  expect(body.error["code"]).toBe(code);
  expect(body.error["requestId"]).toBe(requestId);
  expect(typeof body.error["message"]).toBe("string");
  expect(body.error["message"]).not.toBe("");
  if (options.status !== undefined) {
    expect(body.error["status"]).toBe(options.status);
  }
  if (options.currentMainRevisionToken !== undefined) {
    expect(body.error["current_main_revision_token"]).toBe(options.currentMainRevisionToken);
  }
  return body.error;
}

export function expectActionBody(
  body: Record<string, unknown>,
  expected: {
    readonly projectId: string;
    readonly status: string;
    readonly roundNumber: number;
    readonly assigneeId: string | null;
    readonly selfReview?: boolean;
  },
): void {
  expect(sortedKeys(body)).toEqual(ACTION_KEYS);
  expect(body["project_id"]).toBe(expected.projectId);
  expect(typeof body["mr_id"]).toBe("string");
  expect(String(body["mr_id"]).length).toBeGreaterThan(0);
  expect(body["status"]).toBe(expected.status);
  expect(body["round_number"]).toBe(expected.roundNumber);
  expect(body["assignee_id"]).toBe(expected.assigneeId);
  if (expected.selfReview !== undefined) {
    expect(body["self_review"]).toBe(expected.selfReview);
  }
  expect(Array.isArray(body["collaborator_ids"])).toBe(true);
}

export async function cleanupMrRoutePrefix(handle: DatabaseHandle, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  await handle.pool.query(`alter table "public"."paragraph_versions" disable trigger user`);
  try {
    await handle.pool.query(`delete from "public"."sessions" where user_id like $1`, [pattern]);
    await handle.pool.query(
      `delete from "public"."notifications" where user_id like $1 or project_id like $1`,
      [pattern],
    );
    await handle.pool.query(`delete from "public"."notification_outbox" where op_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."merge_idempotency" where mr_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."merge_request_rounds" where mr_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(
      `delete from "public"."merge_request_collaborators" where mr_id like $1`,
      [pattern],
    );
    await handle.pool.query(`delete from "public"."merge_requests" where id like $1`, [pattern]);
    await handle.pool.query(`delete from "public"."paragraph_versions" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."paragraphs" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."main_revisions" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."branch_commits" where branch_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."branches" where project_id like $1`, [pattern]);
    await handle.pool.query(
      `delete from "public"."member_removal_events" where project_id like $1`,
      [pattern],
    );
    await handle.pool.query(`delete from "public"."project_members" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."projects" where id like $1`, [pattern]);
    await handle.pool.query(`delete from "public"."users" where id like $1`, [pattern]);
  } finally {
    await handle.pool.query(`alter table "public"."paragraph_versions" enable trigger user`);
  }
}

export const STATUS_PENDING = MR_STATUS[0];
export const STATUS_IN_REVIEW = MR_STATUS[1];
export const STATUS_AWAITING_AUTHOR = MR_STATUS[2];
export const STATUS_APPROVED_PENDING_MERGE = MR_STATUS[3];
export const STATUS_APPROVED_CONFLICTED = MR_STATUS[4];
export const STATUS_APPROVED_SELF = MR_STATUS[5];
export const STATUS_MERGED = MR_STATUS[6];
export const STATUS_CLOSED = MR_STATUS[7];

export const ROLE_OWNER = PROJECT_ROLE[0];
