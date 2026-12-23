/**
 * 仓储只读原语 getBranchHeadCommitId 的集成测试（02 §2.1.2）。
 *
 * 覆盖：无提交返回 null；多次提交取 seq 最大的 commit id（不是最早或任意一条）。
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { branchCommits, branches, projects, users } from "@db/schema";
import { getBranchHeadCommitId } from "@server/repositories";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const BASE_TIME = new Date("2026-01-01T00:00:00.000Z");
const createPrefix = (label: string): string => `it-repo-branch-commits-${label}-${randomUUID()}`;

async function cleanupPrefix(handle: DatabaseHandle, prefix: string): Promise<void> {
  const pattern = `${prefix}%`;
  await handle.pool.query(`delete from "public"."branch_commits" where branch_id like $1`, [
    pattern,
  ]);
  await handle.pool.query(`delete from "public"."branches" where project_id like $1`, [pattern]);
  await handle.pool.query(`delete from "public"."member_removal_events" where project_id like $1`, [
    pattern,
  ]);
  await handle.pool.query(`delete from "public"."projects" where id like $1`, [pattern]);
  await handle.pool.query(`delete from "public"."users" where id like $1`, [pattern]);
}

suite("仓储只读原语：getBranchHeadCommitId（02 §2.1.2）", () => {
  const prefix = createPrefix("head");
  const projectId = `${prefix}-project`;
  const branchId = `${prefix}-branch`;
  const emptyBranchId = `${prefix}-branch-empty`;
  const ownerId = `${prefix}-owner`;
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    const db = handle.db;
    await cleanupPrefix(handle, prefix);
    await db.insert(projects).values({
      id: projectId,
      slug: `${prefix}-slug`,
      name: `${prefix} 项目`,
      intro: `${prefix} 简介`,
      mainRevisionToken: `${prefix}-token-0`,
      createdAt: BASE_TIME,
      updatedAt: BASE_TIME,
    });
    await db.insert(users).values({
      id: ownerId,
      emailNormalized: `${ownerId}@example.test`,
      displayName: ownerId,
      passwordHash: "argon2id$test",
      emailVerifiedAt: BASE_TIME,
    });
    await db.insert(branches).values([
      {
        id: branchId,
        projectId,
        ownerId,
        name: `${prefix}-branch-name`,
        createdAt: BASE_TIME,
      },
      {
        id: emptyBranchId,
        projectId,
        ownerId,
        name: `${prefix}-empty-branch-name`,
        createdAt: BASE_TIME,
      },
    ]);
    await db.insert(branchCommits).values([
      {
        id: `${prefix}-commit-1`,
        branchId,
        seq: 1,
        contentHash: "hash-1",
        createdAt: new Date(BASE_TIME.getTime() + 1000),
      },
      {
        id: `${prefix}-commit-2`,
        branchId,
        seq: 2,
        contentHash: "hash-2",
        createdAt: new Date(BASE_TIME.getTime() + 2000),
      },
    ]);
  }, 30_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupPrefix(handle, prefix);
      await handle.pool.end();
    }
  }, 30_000);

  it("分支无提交时返回 null", async () => {
    expect(await getBranchHeadCommitId(database().db, emptyBranchId)).toBeNull();
  });

  it("多次提交时返回最新 seq 的 commit id", async () => {
    expect(await getBranchHeadCommitId(database().db, branchId)).toBe(`${prefix}-commit-2`);
    // 不存在分支同样返回 null，不抛异常（由调用方按空快照处理）。
    expect(await getBranchHeadCommitId(database().db, `${prefix}-missing-branch`)).toBeNull();
  });
});
