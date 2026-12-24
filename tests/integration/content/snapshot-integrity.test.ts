import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import {
  BRANCH_COMMIT_SOURCE,
  MAIN_REVISION_SOURCE,
  allocateParagraphIds,
  appendMainRevisionWithSnapshot,
  insertSnapshot,
  listBySource,
} from "@server/repositories";
import { aggregateContentHash } from "@server/domain/content-snapshot";

import { probeDatabase, reportSkip } from "../support/database";
import {
  acquireContentLock,
  activeEntry,
  cleanupContentPrefix,
  connectContentDatabase,
  createContentPrefix,
  positionsOf,
  seedContentProject,
  snapshotOf,
  tombstoneEntry,
} from "./support";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("内容快照完整性、顺序连续与段落身份（02 §2.1 / 05 §3.2 C1 C2 C6）", () => {
  const prefix = createContentPrefix("integrity");
  let handle: DatabaseHandle | undefined;
  let release: (() => Promise<void>) | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectContentDatabase(probe.available ? probe.url : "");
    release = await acquireContentLock(handle);
    await cleanupContentPrefix(handle, prefix);
  }, 30_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupContentPrefix(handle, prefix);
      await release?.();
      await handle.pool.end();
    }
  }, 30_000);

  it("C1：主干版本 position 从 0 连续、段落集合只增不减、孤立 source_id 为 0", async () => {
    const projectId = `${prefix}-c1`;
    await seedContentProject(database().db, projectId);
    const firstTwo = await database().db.transaction((tx) =>
      allocateParagraphIds(tx, { projectId, count: 2 }),
    );
    const [first, second] = firstTwo;
    if (first === undefined || second === undefined) {
      throw new Error("段落 ID 分配失败");
    }

    const initialToken = `${projectId}-token-0`;
    const v1 = snapshotOf([activeEntry(first, 0, "甲"), activeEntry(second, 1, "乙")]);
    const appendFirst = await database().db.transaction((tx) =>
      appendMainRevisionWithSnapshot(tx, {
        projectId,
        expectedSeq: 0,
        expectedToken: initialToken,
        nextToken: `${projectId}-token-1`,
        snapshot: v1,
      }),
    );
    expect(appendFirst.ok).toBe(true);

    const [third] = await database().db.transaction((tx) =>
      allocateParagraphIds(tx, { projectId, count: 1 }),
    );
    if (third === undefined) {
      throw new Error("新段落 ID 分配失败");
    }
    const v2 = snapshotOf([
      activeEntry(first, 0, "甲改"),
      tombstoneEntry(second, 1),
      activeEntry(third, 2, "丙"),
    ]);
    const appendSecond = await database().db.transaction((tx) =>
      appendMainRevisionWithSnapshot(tx, {
        projectId,
        expectedSeq: 1,
        expectedToken: `${projectId}-token-1`,
        nextToken: `${projectId}-token-2`,
        snapshot: v2,
      }),
    );
    expect(appendSecond.ok).toBe(true);

    const versionOne = await listBySource(database().db, {
      projectId,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: "1",
    });
    expect(positionsOf(versionOne)).toEqual([0, 1]);
    expect(versionOne.every((row) => row.projectId === projectId)).toBe(true);
    expect(new Set(versionOne.map((row) => row.paragraphId)).size).toBe(versionOne.length);
    expect(versionOne.map((row) => row.paragraphId)).toEqual([first, second]);

    const versionTwo = await listBySource(database().db, {
      projectId,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: "2",
    });
    expect(positionsOf(versionTwo)).toEqual([0, 1, 2]);
    expect(versionTwo.every((row) => row.projectId === projectId)).toBe(true);
    const secondIds = versionTwo.map((row) => row.paragraphId);
    expect(new Set(secondIds).size).toBe(secondIds.length);
    expect(new Set(secondIds)).toEqual(new Set([first, second, third]));
    const previousIds = new Set(versionOne.map((row) => row.paragraphId));
    expect(secondIds.every((id) => previousIds.has(id) || id === third)).toBe(true);
    const difference = secondIds.filter((id) => !previousIds.has(id));
    expect(difference).toEqual([third]);
    expect(versionTwo[1]?.isTombstone).toBe(true);
    expect(versionTwo[1]?.content).toBe("");

    // 分支来源也落一版完整快照，验证两类来源的孤立引用计数均为 0。
    const userId = `${projectId}-user`;
    const branchId = `${projectId}-branch`;
    const commitId = `${projectId}-commit-1`;
    await database().pool.query(
      `insert into "public"."users" (id, email_normalized, display_name, password_hash)
       values ($1, $2, $3, $4)`,
      [userId, `${projectId}-user@example.test`, "branch-owner", "argon2id$test"],
    );
    await database().pool.query(
      `insert into "public"."branches" (id, project_id, owner_id, name) values ($1, $2, $3, $4)`,
      [branchId, projectId, userId, "branch-name"],
    );
    await database().pool.query(
      `insert into "public"."branch_commits" (id, branch_id, seq, content_hash)
       values ($1, $2, 1, $3)`,
      [commitId, branchId, aggregateContentHash(v1)],
    );
    await database().db.transaction((tx) =>
      insertSnapshot(tx, {
        projectId,
        sourceType: BRANCH_COMMIT_SOURCE,
        sourceId: commitId,
        snapshot: v1,
      }),
    );

    const orphanRows = await database().pool.query<{ total: number }>(
      `select count(*)::int as total
         from "public"."paragraph_versions" pv
        where pv.project_id = $1
          and (
            (pv.source_type = $2 and not exists (
               select 1 from "public"."main_revisions" mr
                where mr.project_id = pv.project_id and mr.seq::text = pv.source_id
            ))
            or (pv.source_type = $3 and not exists (
               select 1 from "public"."branch_commits" bc
                where bc.id = pv.source_id
            ))
          )`,
      [projectId, MAIN_REVISION_SOURCE, BRANCH_COMMIT_SOURCE],
    );
    expect(orphanRows.rows[0]?.total).toBe(0);
  });

  it("C2：重复写入与 position 冲突被唯一键拒绝，旧版本保持不变", async () => {
    const projectId = `${prefix}-c2`;
    await seedContentProject(database().db, projectId);
    const allocated = await database().db.transaction((tx) =>
      allocateParagraphIds(tx, { projectId, count: 3 }),
    );
    const [first, second, third] = allocated;
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error("段落 ID 分配失败");
    }

    const sourceId = `${projectId}-source-1`;
    const snapshot = snapshotOf([activeEntry(first, 0, "一"), activeEntry(second, 1, "二")]);
    await database().db.transaction((tx) =>
      insertSnapshot(tx, {
        projectId,
        sourceType: BRANCH_COMMIT_SOURCE,
        sourceId,
        snapshot,
      }),
    );

    await expect(
      database().db.transaction((tx) =>
        insertSnapshot(tx, {
          projectId,
          sourceType: BRANCH_COMMIT_SOURCE,
          sourceId,
          snapshot,
        }),
      ),
    ).rejects.toMatchObject({ cause: { code: "23505" } });

    await expect(
      database().db.transaction((tx) =>
        insertSnapshot(tx, {
          projectId,
          sourceType: BRANCH_COMMIT_SOURCE,
          sourceId,
          snapshot: snapshotOf([activeEntry(third, 0, "占位")]),
        }),
      ),
    ).rejects.toMatchObject({
      cause: { code: "23505", constraint: "paragraph_versions_source_position_uq" },
    });

    // 直接写入一条 pos=5 的既有行，再走仓储写同一段落 pos=0，只撞段落唯一键。
    const isolatedSource = `${projectId}-source-isolated`;
    await database().pool.query(
      `insert into "public"."paragraph_versions"
         (id, project_id, paragraph_id, source_type, source_id, position, content, content_hash)
       values ($1, $2, $3, $4, $5, 5, $6, $7)`,
      [
        `${projectId}-isolated-row`,
        projectId,
        first,
        BRANCH_COMMIT_SOURCE,
        isolatedSource,
        "孤立行",
        activeEntry(first, 5, "孤立行").contentHash,
      ],
    );
    await expect(
      database().db.transaction((tx) =>
        insertSnapshot(tx, {
          projectId,
          sourceType: BRANCH_COMMIT_SOURCE,
          sourceId: isolatedSource,
          snapshot: snapshotOf([activeEntry(first, 0, "重复段落")]),
        }),
      ),
    ).rejects.toMatchObject({
      cause: { code: "23505", constraint: "paragraph_versions_source_paragraph_uq" },
    });

    const beforeNewVersion = await listBySource(database().db, {
      projectId,
      sourceType: BRANCH_COMMIT_SOURCE,
      sourceId,
    });
    await database().db.transaction((tx) =>
      insertSnapshot(tx, {
        projectId,
        sourceType: BRANCH_COMMIT_SOURCE,
        sourceId: `${projectId}-source-2`,
        snapshot: snapshotOf([activeEntry(first, 0, "一·新版"), activeEntry(second, 1, "二")]),
      }),
    );
    const afterNewVersion = await listBySource(database().db, {
      projectId,
      sourceType: BRANCH_COMMIT_SOURCE,
      sourceId,
    });
    expect(afterNewVersion).toEqual(beforeNewVersion);
    expect(positionsOf(afterNewVersion)).toEqual([0, 1]);
    expect(afterNewVersion.map((row) => row.content)).toEqual(["一", "二"]);
  });
});
