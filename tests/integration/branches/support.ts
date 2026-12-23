/**
 * 分支创建与分支提交集成测试的共享装配（07 §10：真实库、唯一前缀造数、用例清理）。
 *
 * 与 write-routes/support 共用会话与 CSRF 构造，避免在用例内复制鉴权细节。
 */
import { randomUUID } from "node:crypto";

import type { DatabaseHandle } from "@db/client";
import { projectMembers, projects, users } from "@db/schema";
import type { Database } from "@server/repositories";
import { AUTHOR_ROLE, OWNER_ROLE, READER_ROLE, REVIEWER_ROLE } from "@server/repositories";

import { acquireContentLock } from "../content/support";

const BASE_TIME = new Date("2026-01-01T00:00:00.000Z");

export interface BranchScenario {
  readonly prefix: string;
  readonly projectId: string;
  readonly slug: string;
  readonly ownerId: string;
  readonly authorId: string;
  readonly reviewerId: string;
  readonly readerId: string;
  readonly outsiderId: string;
}

function createPrefix(label: string): string {
  return `it-branch-${label}-${randomUUID()}`;
}

/** 一次性建好 4 类有效成员与 1 名非成员；项目本身走真实 projects / project_members 行。 */
export async function seedBranchScenario(
  db: Database,
  label: string,
  options: { readonly archived?: boolean } = {},
): Promise<BranchScenario> {
  const prefix = createPrefix(label);
  const projectId = `${prefix}-project`;
  const slug = `${prefix}-slug`;
  await db.insert(projects).values({
    id: projectId,
    slug,
    name: `${prefix} 项目`,
    intro: `${prefix} 简介`,
    mainRevisionToken: `${prefix}-token-0`,
    archivedAt: options.archived === true ? BASE_TIME : null,
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
  });

  const ownerId = `${prefix}-user-owner`;
  const authorId = `${prefix}-user-author`;
  const reviewerId = `${prefix}-user-reviewer`;
  const readerId = `${prefix}-user-reader`;
  const outsiderId = `${prefix}-user-outsider`;
  const userIds = [ownerId, authorId, reviewerId, readerId, outsiderId];
  await db.insert(users).values(
    userIds.map((id) => ({
      id,
      emailNormalized: `${id}@example.test`,
      passwordHash: "argon2id$test",
      displayName: id,
      emailVerifiedAt: BASE_TIME,
    })),
  );
  await db.insert(projectMembers).values([
    { projectId, userId: ownerId, role: OWNER_ROLE, joinedAt: BASE_TIME },
    { projectId, userId: authorId, role: AUTHOR_ROLE, joinedAt: BASE_TIME },
    { projectId, userId: reviewerId, role: REVIEWER_ROLE, joinedAt: BASE_TIME },
    { projectId, userId: readerId, role: READER_ROLE, joinedAt: BASE_TIME },
  ]);

  return { prefix, projectId, slug, ownerId, authorId, reviewerId, readerId, outsiderId };
}

// paragraph_versions 的不可变触发器会拒绝 DELETE，清理时短暂停用；与内容测试共用同一把锁。
export async function cleanupBranchPrefix(handle: DatabaseHandle, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  await handle.pool.query(`delete from "public"."sessions" where user_id like $1`, [pattern]);
  await handle.pool.query(`alter table "public"."paragraph_versions" disable trigger user`);
  try {
    await handle.pool.query(`delete from "public"."paragraph_versions" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."paragraphs" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(
      `delete from "public"."branch_commits"
        where branch_id in (select id from "public"."branches" where project_id like $1)`,
      [pattern],
    );
    // merge_requests.branch_id 引用 branches，必须先删 MR 再删分支。
    await handle.pool.query(`delete from "public"."merge_requests" where project_id like $1`, [
      pattern,
    ]);
    await handle.pool.query(`delete from "public"."branches" where project_id like $1`, [pattern]);
    await handle.pool.query(`delete from "public"."main_revisions" where project_id like $1`, [
      pattern,
    ]);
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

export interface RawRequestOptions {
  readonly path: string;
  readonly requestId: string;
  readonly cookie?: string;
  readonly csrfToken?: string;
  readonly body?: unknown;
}

/** writeRequest 无法只带 Cookie 不带 CSRF，这里补一个只构造请求头的助手用于 CSRF 负向用例。 */
export function postJson(options: RawRequestOptions): Request {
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
    method: "POST",
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

export { acquireContentLock };
