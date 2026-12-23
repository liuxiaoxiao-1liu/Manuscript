/**
 * 评论与讨论串集成测试的共享装配（07 §10：真实库、唯一前缀、可清理）。
 */
import { randomUUID } from "node:crypto";

import { like } from "drizzle-orm";

import { TRANSITION_ID, type MrStatus } from "@contracts/enums";
import {
  comments,
  mergeRequestCollaborators,
  mergeRequestRounds,
  mergeRequests,
  paragraphs,
  sessions,
  threads,
} from "@db/schema";
import {
  SESSION_COOKIE_NAME,
  createAuthConfig,
  createAuthContext,
  issueSession,
  type AuthContext,
} from "@server/auth";
import type { Database } from "@server/repositories";

import {
  STATUS_IN_REVIEW,
  STATUS_PENDING,
  atSeconds,
  cleanupServicePrefix,
  createServicePrefix,
  seedScenario,
  type ScenarioIds,
} from "../services/support/read-fixtures";

export { STATUS_IN_REVIEW, STATUS_PENDING, atSeconds, createServicePrefix };

export const EVENT_T9 = TRANSITION_ID[8];
export const EVENT_T16 = TRANSITION_ID[15];

export interface CommentsScenario extends ScenarioIds {
  readonly paragraphOneId: string;
  readonly paragraphTwoId: string;
  readonly mrRounds: string;
  readonly mrHistory: string;
  readonly inReviewCommentId: string;
  readonly roundsRoundOneCommentId: string;
  readonly roundsRoundTwoCommentId: string;
  readonly historyRoundOneCommentId: string;
  readonly baseThreadId: string;
}

export interface ExtraMrOptions {
  readonly id: string;
  readonly roundNumber?: number;
  readonly assigneeId?: string | null;
  readonly status?: MrStatus;
  readonly withCollaborator?: boolean;
  readonly createdAt?: Date;
}

export async function seedExtraMr(
  db: Database,
  scenario: ScenarioIds,
  options: ExtraMrOptions,
): Promise<string> {
  const createdAt = options.createdAt ?? atSeconds(25);
  await db.insert(mergeRequests).values({
    id: options.id,
    projectId: scenario.projectId,
    authorId: scenario.authorId,
    assigneeId: options.assigneeId === undefined ? scenario.reviewerId : options.assigneeId,
    branchId: scenario.branchId,
    status: options.status ?? STATUS_IN_REVIEW,
    roundNumber: options.roundNumber ?? 1,
    closeReason: null,
    approvedBaseToken: null,
    wasSelfReview: false,
    createdAt,
    updatedAt: createdAt,
  });
  if (options.withCollaborator === true) {
    await db.insert(mergeRequestCollaborators).values({
      mrId: options.id,
      userId: scenario.collaboratorId,
      createdAt: atSeconds(26),
    });
  }
  return options.id;
}

export function newExtraMrId(prefix: string, label: string): string {
  return `${prefix}-mr-${label}-${randomUUID()}`;
}

async function seedComment(
  db: Database,
  input: {
    readonly id: string;
    readonly mrId: string;
    readonly roundNumber: number;
    readonly paragraphId: string | null;
    readonly authorId: string;
    readonly threadId: string | null;
    readonly body: string;
    readonly createdAt: Date;
  },
): Promise<void> {
  await db.insert(comments).values(input);
}

export async function seedCommentsScenario(
  db: Database,
  prefix: string,
  options: { readonly archived?: boolean } = {},
): Promise<CommentsScenario> {
  const base = await seedScenario(db, prefix, options);
  const paragraphOneId = `${prefix}-paragraph-1`;
  const paragraphTwoId = `${prefix}-paragraph-2`;
  await db.insert(paragraphs).values([
    { id: paragraphOneId, projectId: base.projectId, createdAt: atSeconds(30) },
    { id: paragraphTwoId, projectId: base.projectId, createdAt: atSeconds(31) },
  ]);
  const mrRounds = await seedExtraMr(db, base, {
    id: newExtraMrId(prefix, "rounds"),
    roundNumber: 2,
    createdAt: atSeconds(30),
  });
  const mrHistory = await seedExtraMr(db, base, {
    id: newExtraMrId(prefix, "history"),
    roundNumber: 2,
    createdAt: atSeconds(31),
  });
  await db.insert(mergeRequestRounds).values([
    {
      id: `${prefix}-round-1`,
      mrId: mrRounds,
      roundNumber: 1,
      createdAt: atSeconds(32),
      voidedAt: atSeconds(33),
      voidedByEvent: EVENT_T9,
    },
    {
      id: `${prefix}-round-2`,
      mrId: mrRounds,
      roundNumber: 2,
      createdAt: atSeconds(34),
      voidedAt: null,
    },
    {
      id: `${prefix}-history-round-1`,
      mrId: mrHistory,
      roundNumber: 1,
      createdAt: atSeconds(35),
      voidedAt: atSeconds(36),
      voidedByEvent: EVENT_T16,
    },
    {
      id: `${prefix}-history-round-2`,
      mrId: mrHistory,
      roundNumber: 2,
      createdAt: atSeconds(37),
      voidedAt: null,
    },
  ]);
  const inReviewCommentId = await seedBaselineComments(db, base, {
    prefix,
    mrRounds,
    mrHistory,
  });
  const baseThreadId = `${prefix}-thread-base`;
  await db.insert(threads).values({
    id: baseThreadId,
    mrId: base.mrInReview,
    paragraphId: paragraphOneId,
    status: "open",
    createdAt: atSeconds(44),
  });
  return {
    ...base,
    paragraphOneId,
    paragraphTwoId,
    mrRounds,
    mrHistory,
    inReviewCommentId,
    roundsRoundOneCommentId: `${prefix}-comment-round-1`,
    roundsRoundTwoCommentId: `${prefix}-comment-round-2`,
    historyRoundOneCommentId: `${prefix}-comment-history-1`,
    baseThreadId,
  };
}

async function seedBaselineComments(
  db: Database,
  base: ScenarioIds,
  input: {
    readonly prefix: string;
    readonly mrRounds: string;
    readonly mrHistory: string;
  },
): Promise<string> {
  const inReviewCommentId = `${input.prefix}-comment-inreview`;
  await seedComment(db, {
    id: inReviewCommentId,
    mrId: base.mrInReview,
    roundNumber: 1,
    paragraphId: null,
    authorId: base.authorId,
    threadId: null,
    body: "default mr comment",
    createdAt: atSeconds(40),
  });
  await seedComment(db, {
    id: `${input.prefix}-comment-round-1`,
    mrId: input.mrRounds,
    roundNumber: 1,
    paragraphId: null,
    authorId: base.authorId,
    threadId: null,
    body: "round one",
    createdAt: atSeconds(41),
  });
  await seedComment(db, {
    id: `${input.prefix}-comment-round-2`,
    mrId: input.mrRounds,
    roundNumber: 2,
    paragraphId: null,
    authorId: base.reviewerId,
    threadId: null,
    body: "round two",
    createdAt: atSeconds(42),
  });
  await seedComment(db, {
    id: `${input.prefix}-comment-history-1`,
    mrId: input.mrHistory,
    roundNumber: 1,
    paragraphId: null,
    authorId: base.authorId,
    threadId: null,
    body: "history round one",
    createdAt: atSeconds(43),
  });
  return inReviewCommentId;
}

const silentLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export interface IdentityAuth {
  readonly cookie: string;
  readonly csrfToken: string;
}

export function installCommentsRuntime(db: Database): AuthContext {
  const config = createAuthConfig({ password: { memoryCost: 19_456, timeCost: 2 } });
  const context = createAuthContext({ db, config, logger: silentLogger });
  return context;
}

export async function authFor(context: AuthContext, userId: string): Promise<IdentityAuth> {
  const issued = await issueSession(context, { userId });
  return {
    cookie: `${SESSION_COOKIE_NAME}=${issued.sessionToken}`,
    csrfToken: issued.csrfToken,
  };
}

export interface JsonRequestOptions {
  readonly method: "POST" | "PATCH";
  readonly path: string;
  readonly requestId: string;
  readonly cookie?: string | undefined;
  readonly csrfToken?: string | undefined;
  readonly body?: unknown;
}

export function jsonRequest(options: JsonRequestOptions): Request {
  const headers: Record<string, string> = { "X-Request-Id": options.requestId };
  if (options.cookie !== undefined) {
    headers["Cookie"] = options.cookie;
  }
  if (options.csrfToken !== undefined) {
    headers["X-CSRF-Token"] = options.csrfToken;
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

export function getRequest(path: string, requestId: string, cookie?: string): Request {
  const headers: Record<string, string> = { "X-Request-Id": requestId };
  if (cookie !== undefined) {
    headers["Cookie"] = cookie;
  }
  return new Request(`http://localhost${path}`, { method: "GET", headers });
}

export function sortedKeys(record: Record<string, unknown>): string[] {
  return Object.keys(record).sort();
}

export async function readJsonRecord(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

export function expectOkHeaders(response: Response, requestId: string): void {
  if (response.headers.get("X-Request-Id") !== requestId) {
    throw new Error(`X-Request-Id 不一致：期望 ${requestId}`);
  }
  if (!(response.headers.get("Cache-Control") ?? "").includes("no-store")) {
    throw new Error("Cache-Control 缺少 no-store");
  }
}

export async function expectApiError(
  response: Response,
  status: number,
  code: string,
  requestId: string,
): Promise<void> {
  const body = (await response.json()) as { error: Record<string, unknown> };
  if (response.status !== status) {
    throw new Error(`状态码期望 ${status}，实际 ${response.status}`);
  }
  expectOkHeaders(response, requestId);
  if (Object.keys(body).join(",") !== "error") {
    throw new Error(`错误信封顶层键集不符：${Object.keys(body).join(",")}`);
  }
  const errorKeys = Object.keys(body.error).sort().join(",");
  if (errorKeys !== "code,message,requestId") {
    throw new Error(`错误信封键集不符：${errorKeys}`);
  }
  if (body.error["code"] !== code) {
    throw new Error(`错误码期望 ${code}，实际 ${String(body.error["code"])}`);
  }
  if (body.error["requestId"] !== requestId) {
    throw new Error("error.requestId 不一致");
  }
  if (response.headers.get("set-cookie") !== null) {
    throw new Error("错误响应不应携带 Set-Cookie");
  }
}

export async function cleanupCommentsPrefix(db: Database, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  await db.delete(comments).where(like(comments.mrId, pattern));
  await db.delete(threads).where(like(threads.mrId, pattern));
  await db.delete(paragraphs).where(like(paragraphs.projectId, pattern));
  await db.delete(sessions).where(like(sessions.userId, pattern));
  await cleanupServicePrefix(db, prefix);
}
