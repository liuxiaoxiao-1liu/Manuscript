/**
 * MR 写路由集成测试共享装配：运行时、请求与场景造数。
 */
import { silentLogger } from "../../support/silent-logger";
import { randomUUID } from "node:crypto";

import { branches, projectMembers, projects, users } from "@db/schema";
import type { DatabaseHandle } from "@db/client";
import type { ProjectRole } from "@contracts/enums";
import {
  SESSION_COOKIE_NAME,
  createAuthConfig,
  createAuthContext,
  issueSession,
  type AuthContext,
} from "@server/auth";
import type { Database } from "@server/repositories";
import { AUTHOR_ROLE, OWNER_ROLE, REVIEWER_ROLE } from "@server/repositories";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

export const TEST_NOW = new Date("2026-01-02T03:04:05.000Z");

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
