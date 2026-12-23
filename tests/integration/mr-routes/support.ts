/**
 * MR 写路由集成测试共享装配（07 §10：真实库、唯一前缀造数、用例内清理）。
 *
 * 只放测试夹具与断言助手；业务断言留在用例文件，避免把规则写成第二份事实源。
 */
import { randomUUID } from "node:crypto";

import { expect } from "vitest";

import { eq, like, or } from "drizzle-orm";

import type { DatabaseHandle } from "@db/client";
import {
  branchCommits,
  branches,
  mainRevisions,
  mergeRequestCollaborators,
  mergeRequestRounds,
  mergeRequests,
  projectMembers,
  projects,
  users,
} from "@db/schema";
import {
  MR_STATUS,
  PROJECT_ROLE,
  type CloseReason,
  type MrStatus,
  type ProjectRole,
} from "@contracts/enums";
import {
  SESSION_COOKIE_NAME,
  createAuthConfig,
  createAuthContext,
  issueSession,
  type AuthContext,
} from "@server/auth";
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

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

export const TEST_NOW = new Date("2026-01-02T03:04:05.000Z");

const silentLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

const CONTENT_SERIALIZATION_KEY = 20261216;

export interface AuthHeaders {
  readonly cookie: string;
  readonly csrfToken: string;
}

export function installRouteRuntime(db: Database): AuthContext {
  const config = createAuthConfig({ password: { memoryCost: 19_456, timeCost: 2 } });
  const context = createAuthContext({ db, config, logger: silentLogger });
  setAuthRuntime({ context, secureCookies: false });
  return context;
}

export async function authFor(context: AuthContext, userId: string): Promise<AuthHeaders> {
  const issued = await issueSession(context, { userId });
  return {
    cookie: `${SESSION_COOKIE_NAME}=${issued.sessionToken}`,
    csrfToken: issued.csrfToken,
  };
}

export interface WriteRequestOptions {
  readonly method: "POST" | "DELETE";
  readonly path: string;
  readonly requestId: string;
  readonly auth?: AuthHeaders;
  readonly body?: unknown;
  readonly idempotencyKey?: string;
}

export function writeRequest(options: WriteRequestOptions): Request {
  const headers: Record<string, string> = { "X-Request-Id": options.requestId };
  if (options.auth !== undefined) {
    headers["Cookie"] = options.auth.cookie;
    headers["X-CSRF-Token"] = options.auth.csrfToken;
  }
  if (options.idempotencyKey !== undefined) {
    headers["Idempotency-Key"] = options.idempotencyKey;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  return new Request(`http://localhost${options.path}`, {
    method: options.method,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

export function paramsOf<P>(params: P): { readonly params: Promise<P> } {
  return { params: Promise.resolve(params) };
}

export function createMrRoutePrefix(label: string): string {
  return `it-mr-route-${label}-${randomUUID()}`;
}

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

export interface MrScenario {
  readonly prefix: string;
  readonly projectId: string;
  readonly slug: string;
  readonly initialMainToken: string;
  readonly ownerId: string;
  readonly authorId: string;
  readonly reviewerId: string;
  readonly reviewer2Id: string;
  readonly peer1Id: string;
  readonly peer2Id: string;
  readonly peer3Id: string;
  readonly peer4Id: string;
  readonly outsiderId: string;
  readonly branchId: string;
  readonly ownerBranchId: string;
}

export interface SeedScenarioOptions {
  readonly solo?: boolean;
  readonly archived?: boolean;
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
): Promise<MrScenario> {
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
    peer1Id: `${prefix}-user-peer1`,
    peer2Id: `${prefix}-user-peer2`,
    peer3Id: `${prefix}-user-peer3`,
    peer4Id: `${prefix}-user-peer4`,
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
          { userId: ids.peer1Id, role: AUTHOR_ROLE },
          { userId: ids.peer2Id, role: AUTHOR_ROLE },
          { userId: ids.peer3Id, role: AUTHOR_ROLE },
          { userId: ids.peer4Id, role: AUTHOR_ROLE },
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
  const branchRows =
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
export { like, or };
