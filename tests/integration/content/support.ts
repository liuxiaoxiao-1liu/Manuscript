import { randomUUID } from "node:crypto";

import { createDatabase, type DatabaseHandle } from "@db/client";
import { projects } from "@db/schema";
import {
  EMPTY_CONTENT_HASH,
  computeContentHash,
  type ContentSnapshot,
  type ParagraphSnapshotEntry,
} from "@server/domain/content-snapshot";
import type { Database } from "@server/repositories";

// 07 §10：用例自建数据并清理，用唯一前缀隔离，禁止依赖固定 ID 与预置数据。
export function createContentPrefix(label: string): string {
  return `it-content-${label}-${randomUUID()}`;
}

export function connectContentDatabase(url: string): DatabaseHandle {
  return createDatabase(url, 4);
}

// paragraph_versions 的不可变触发器会拒绝 DELETE；清理夹具时需要短暂停用触发器。
// 用独立键的 advisory lock 串行化内容测试，避免停用期间干扰其他用例的不可变断言。
const CONTENT_SERIALIZATION_KEY = 20261216;

export async function acquireContentLock(handle: DatabaseHandle): Promise<() => Promise<void>> {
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

export async function seedContentProject(db: Database, projectId: string): Promise<void> {
  await db.insert(projects).values({
    id: projectId,
    slug: `${projectId}-slug`,
    name: `${projectId} 项目`,
    mainRevisionToken: `${projectId}-token-0`,
  });
}

export async function cleanupContentPrefix(handle: DatabaseHandle, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  await handle.pool.query(`alter table "public"."paragraph_versions" disable trigger user`);
  try {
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
    await handle.pool.query(`delete from "public"."projects" where id like $1`, [pattern]);
    await handle.pool.query(`delete from "public"."users" where id like $1`, [pattern]);
  } finally {
    await handle.pool.query(`alter table "public"."paragraph_versions" enable trigger user`);
  }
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

export function positionsOf(rows: readonly { readonly position: number }[]): number[] {
  return rows.map((row) => row.position);
}
