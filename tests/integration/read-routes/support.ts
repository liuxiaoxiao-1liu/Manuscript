/**
 * 只读路由集成测试的共享装配（07 §10：真实库、唯一前缀造数、用例内清理）。
 */
import { expect } from "vitest";

import { like } from "drizzle-orm";

import { sessions } from "@db/schema";
import {
  SESSION_COOKIE_NAME,
  createAuthConfig,
  createAuthContext,
  issueSession,
  type AuthContext,
} from "@server/auth";
import type { Database } from "@server/repositories";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import {
  cleanupServicePrefix,
  EVENT_MERGED,
  seedNotificationRows,
  type ScenarioIds,
} from "../services/support/read-fixtures";

export const MERGE_REQUEST_RESOURCE = "merge_request";

const silentLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export function installReadRouteRuntime(db: Database): AuthContext {
  const config = createAuthConfig({ password: { memoryCost: 19_456, timeCost: 2 } });
  const context = createAuthContext({ db, config, logger: silentLogger });
  setAuthRuntime({ context, secureCookies: false });
  return context;
}

export async function issueCookie(context: AuthContext, userId: string): Promise<string> {
  const issued = await issueSession(context, { userId });
  return `${SESSION_COOKIE_NAME}=${issued.sessionToken}`;
}

export async function cleanupReadPrefix(db: Database, prefix: string): Promise<void> {
  await db.delete(sessions).where(like(sessions.userId, `${prefix}%`));
  await cleanupServicePrefix(db, prefix);
}

export function getRequest(path: string, requestId: string, cookie?: string): Request {
  const headers: Record<string, string> = { "X-Request-Id": requestId };
  if (cookie !== undefined) {
    headers["Cookie"] = cookie;
  }
  return new Request(`http://localhost${path}`, { method: "GET", headers });
}

export function expectCommonHeaders(response: Response, requestId: string): void {
  expect(response.headers.get("X-Request-Id")).toBe(requestId);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
}

export async function expectRouteError(
  response: Response,
  status: number,
  code: string,
  requestId: string,
): Promise<void> {
  const body = (await response.json()) as { error: Record<string, unknown> };
  expect(response.status).toBe(status);
  expectCommonHeaders(response, requestId);
  expect(Object.keys(body)).toEqual(["error"]);
  expect(Object.keys(body.error)).toEqual(["code", "message", "requestId"]);
  expect(body.error["code"]).toBe(code);
  expect(body.error["requestId"]).toBe(requestId);
  expect(response.headers.get("set-cookie")).toBeNull();
}

export async function readJsonRecord(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

export function sortedKeys(record: Record<string, unknown>): string[] {
  return Object.keys(record).sort();
}

/** 三条永久通知给作者、一条给审稿人：与真实时间解耦，分页与 unread_count 断言稳定。 */
export async function seedRouteNotifications(
  db: Database,
  scenario: ScenarioIds,
  prefix: string,
): Promise<void> {
  const now = Date.now();
  await seedNotificationRows(db, [
    {
      id: `${prefix}-rn-author-1`,
      userId: scenario.authorId,
      projectId: scenario.projectId,
      eventType: EVENT_MERGED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrMerged,
      occurredAt: new Date(now - 1000),
      read: false,
      permanent: true,
    },
    {
      id: `${prefix}-rn-author-2`,
      userId: scenario.authorId,
      projectId: scenario.projectId,
      eventType: EVENT_MERGED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrMerged,
      occurredAt: new Date(now - 2000),
      read: false,
      permanent: true,
    },
    {
      id: `${prefix}-rn-author-3`,
      userId: scenario.authorId,
      projectId: scenario.projectId,
      eventType: EVENT_MERGED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrMerged,
      occurredAt: new Date(now - 3000),
      read: true,
      permanent: true,
    },
    {
      id: `${prefix}-rn-reviewer-1`,
      userId: scenario.reviewerId,
      projectId: scenario.projectId,
      eventType: EVENT_MERGED,
      resourceType: MERGE_REQUEST_RESOURCE,
      resourceId: scenario.mrMerged,
      occurredAt: new Date(now - 1500),
      read: false,
      permanent: true,
    },
  ]);
}
