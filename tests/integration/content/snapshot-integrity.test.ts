import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import {
  BRANCH_COMMIT_SOURCE,
  MAIN_REVISION_SOURCE,
  allocateParagraphIds,
  appendMainRevisionWithSnapshot,
  applyTombstoneStates,
  getProjectById,
  insertSnapshot,
  listByParagraph,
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

  it("C2：不同项目可各自写入 main_revision source_id='1'，同项目重复仍被唯一键拒绝（02 §2.1.1 / §2.1.2）", async () => {
    const projectA = `${prefix}-scope-a`;
    const projectB = `${prefix}-scope-b`;
    await seedContentProject(database().db, projectA);
    await seedContentProject(database().db, projectB);

    const allocatedA = await database().db.transaction((tx) =>
      allocateParagraphIds(tx, { projectId: projectA, count: 4 }),
    );
    const allocatedB = await database().db.transaction((tx) =>
      allocateParagraphIds(tx, { projectId: projectB, count: 2 }),
    );
    const [a0, a1, a2, a3] = allocatedA;
    const [b0, b1] = allocatedB;
    if (
      a0 === undefined ||
      a1 === undefined ||
      a2 === undefined ||
      a3 === undefined ||
      b0 === undefined ||
      b1 === undefined
    ) {
      throw new Error("段落 ID 分配失败");
    }

    const snapshotA = snapshotOf([activeEntry(a0, 0, "A 一"), activeEntry(a1, 1, "A 二")]);
    const snapshotB = snapshotOf([activeEntry(b0, 0, "B 一"), activeEntry(b1, 1, "B 二")]);

    // 两个项目各自的第一版主干 source_id 都是 '1'（项目内 seq 作用域），均须写入成功。
    await database().db.transaction((tx) =>
      insertSnapshot(tx, {
        projectId: projectA,
        sourceType: MAIN_REVISION_SOURCE,
        sourceId: "1",
        snapshot: snapshotA,
      }),
    );
    await database().db.transaction((tx) =>
      insertSnapshot(tx, {
        projectId: projectB,
        sourceType: MAIN_REVISION_SOURCE,
        sourceId: "1",
        snapshot: snapshotB,
      }),
    );

    const rowsOfA = await listBySource(database().db, {
      projectId: projectA,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: "1",
    });
    const rowsOfB = await listBySource(database().db, {
      projectId: projectB,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: "1",
    });
    expect(rowsOfA).toHaveLength(2);
    expect(rowsOfB).toHaveLength(2);
    expect(rowsOfA.map((row) => row.content)).toEqual(["A 一", "A 二"]);
    expect(rowsOfB.map((row) => row.content)).toEqual(["B 一", "B 二"]);
    expect(rowsOfA.every((row) => row.projectId === projectA)).toBe(true);
    expect(rowsOfB.every((row) => row.projectId === projectB)).toBe(true);

    // 同项目重复写入同一份快照：仍被唯一键拒绝。
    await expect(
      database().db.transaction((tx) =>
        insertSnapshot(tx, {
          projectId: projectA,
          sourceType: MAIN_REVISION_SOURCE,
          sourceId: "1",
          snapshot: snapshotA,
        }),
      ),
    ).rejects.toMatchObject({ cause: { code: "23505" } });

    // 同项目同 position、不同段落：只撞 position 唯一键。
    await expect(
      database().db.transaction((tx) =>
        insertSnapshot(tx, {
          projectId: projectA,
          sourceType: MAIN_REVISION_SOURCE,
          sourceId: "1",
          snapshot: snapshotOf([activeEntry(a2, 0, "占位一"), activeEntry(a3, 1, "占位二")]),
        }),
      ),
    ).rejects.toMatchObject({
      cause: { code: "23505", constraint: "paragraph_versions_source_position_uq" },
    });

    // 同项目同段落、未占用的 position：只撞段落唯一键。
    await expect(
      database().pool.query(
        `insert into "public"."paragraph_versions"
           (id, project_id, paragraph_id, source_type, source_id, position, content, content_hash)
         values ($1, $2, $3, $4, $5, 7, $6, $7)`,
        [
          `${projectA}-duplicate-paragraph`,
          projectA,
          a0,
          MAIN_REVISION_SOURCE,
          "1",
          "重复段落",
          activeEntry(a0, 7, "重复段落").contentHash,
        ],
      ),
    ).rejects.toMatchObject({
      code: "23505",
      constraint: "paragraph_versions_source_paragraph_uq",
    });

    // 失败写入不改变任何项目已有的行数与内容。
    const counts = await database().pool.query<{ project_id: string; total: number }>(
      `select project_id, count(*)::int as total
         from "public"."paragraph_versions"
        where project_id = any($1::text[])
          and source_type = $2
          and source_id = $3
        group by project_id
        order by project_id`,
      [[projectA, projectB], MAIN_REVISION_SOURCE, "1"],
    );
    expect(counts.rows).toEqual([
      { project_id: projectA, total: 2 },
      { project_id: projectB, total: 2 },
    ]);
    const afterA = await listBySource(database().db, {
      projectId: projectA,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: "1",
    });
    const afterB = await listBySource(database().db, {
      projectId: projectB,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: "1",
    });
    expect(afterA).toEqual(rowsOfA);
    expect(afterB).toEqual(rowsOfB);
  });

  it("C6：删除只打 tombstone，新建段落 ID 不复用，恢复沿用原 ID", async () => {
    const projectId = `${prefix}-c6`;
    await seedContentProject(database().db, projectId);
    const initial = await database().db.transaction((tx) =>
      allocateParagraphIds(tx, { projectId, count: 2 }),
    );
    const [first, second] = initial;
    if (first === undefined || second === undefined) {
      throw new Error("段落 ID 分配失败");
    }

    const sourceOne = `${projectId}-source-1`;
    await database().db.transaction((tx) =>
      insertSnapshot(tx, {
        projectId,
        sourceType: BRANCH_COMMIT_SOURCE,
        sourceId: sourceOne,
        snapshot: snapshotOf([activeEntry(first, 0, "正文一"), activeEntry(second, 1, "正文二")]),
      }),
    );

    const sourceTwo = `${projectId}-source-2`;
    await database().db.transaction((tx) =>
      insertSnapshot(tx, {
        projectId,
        sourceType: BRANCH_COMMIT_SOURCE,
        sourceId: sourceTwo,
        snapshot: snapshotOf([tombstoneEntry(first, 0), activeEntry(second, 1, "正文二")]),
      }),
    );
    const tombstoneAffected = await database().db.transaction((tx) =>
      applyTombstoneStates(tx, {
        projectId,
        states: [
          { paragraphId: first, isTombstone: true },
          { paragraphId: second, isTombstone: false },
        ],
      }),
    );
    expect(tombstoneAffected).toBe(1);

    const paragraphRowsAfterDelete = await database().pool.query<{
      id: string;
      tombstoned_at: Date | null;
    }>(`select id, tombstoned_at from "public"."paragraphs" where project_id = $1 order by id`, [
      projectId,
    ]);
    expect(paragraphRowsAfterDelete.rowCount).toBe(2);
    const tombstoned = paragraphRowsAfterDelete.rows.find((row) => row.id === first);
    const stillActive = paragraphRowsAfterDelete.rows.find((row) => row.id === second);
    expect(tombstoned?.tombstoned_at).not.toBeNull();
    expect(stillActive?.tombstoned_at).toBeNull();

    const [createdAfterDelete] = await database().db.transaction((tx) =>
      allocateParagraphIds(tx, { projectId, count: 1 }),
    );
    if (createdAfterDelete === undefined) {
      throw new Error("新段落 ID 分配失败");
    }
    expect([first, second]).not.toContain(createdAfterDelete);

    const sourceThree = `${projectId}-source-3`;
    await database().db.transaction((tx) =>
      insertSnapshot(tx, {
        projectId,
        sourceType: BRANCH_COMMIT_SOURCE,
        sourceId: sourceThree,
        snapshot: snapshotOf([
          tombstoneEntry(first, 0),
          activeEntry(second, 1, "正文二"),
          activeEntry(createdAfterDelete, 2, "新正文"),
        ]),
      }),
    );

    // 恢复被删段落：沿用原 ID，写 is_tombstone=false 的新版本，历史行不删不改。
    const sourceFour = `${projectId}-source-4`;
    await database().db.transaction((tx) =>
      insertSnapshot(tx, {
        projectId,
        sourceType: BRANCH_COMMIT_SOURCE,
        sourceId: sourceFour,
        snapshot: snapshotOf([
          activeEntry(first, 0, "恢复后的正文"),
          activeEntry(second, 1, "正文二"),
          activeEntry(createdAfterDelete, 2, "新正文"),
        ]),
      }),
    );
    const restoredAffected = await database().db.transaction((tx) =>
      applyTombstoneStates(tx, {
        projectId,
        states: [{ paragraphId: first, isTombstone: false }],
      }),
    );
    expect(restoredAffected).toBe(1);

    const history = await listByParagraph(database().db, {
      projectId,
      paragraphId: first,
      sourceType: BRANCH_COMMIT_SOURCE,
    });
    expect(history.map((row) => row.sourceId)).toEqual([
      sourceOne,
      sourceTwo,
      sourceThree,
      sourceFour,
    ]);
    expect(history.map((row) => row.isTombstone)).toEqual([false, true, true, false]);
    expect(history[0]?.content).toBe("正文一");
    expect(history[3]?.paragraphId).toBe(first);

    const paragraphRowsAfterRestore = await database().pool.query<{ id: string }>(
      `select id from "public"."paragraphs" where project_id = $1`,
      [projectId],
    );
    expect(paragraphRowsAfterRestore.rowCount).toBe(3);
    expect(new Set(paragraphRowsAfterRestore.rows.map((row) => row.id))).toEqual(
      new Set([first, second, createdAfterDelete]),
    );

    const restoredParagraph = await database().pool.query<{ tombstoned_at: Date | null }>(
      `select tombstoned_at from "public"."paragraphs" where id = $1`,
      [first],
    );
    expect(restoredParagraph.rows[0]?.tombstoned_at).toBeNull();

    const [createdAfterRestore] = await database().db.transaction((tx) =>
      allocateParagraphIds(tx, { projectId, count: 1 }),
    );
    expect(createdAfterRestore).toBeDefined();
    expect([first, second, createdAfterDelete]).not.toContain(createdAfterRestore);
  });

  it("外键与项目一致性守卫拒绝跨项目 paragraph_id", async () => {
    const projectA = `${prefix}-fk-a`;
    const projectB = `${prefix}-fk-b`;
    await seedContentProject(database().db, projectA);
    await seedContentProject(database().db, projectB);
    const [paragraphA] = await database().db.transaction((tx) =>
      allocateParagraphIds(tx, { projectId: projectA, count: 1 }),
    );
    const [paragraphB] = await database().db.transaction((tx) =>
      allocateParagraphIds(tx, { projectId: projectB, count: 1 }),
    );
    if (paragraphA === undefined || paragraphB === undefined) {
      throw new Error("段落 ID 分配失败");
    }

    await expect(
      database().db.transaction((tx) =>
        insertSnapshot(tx, {
          projectId: projectA,
          sourceType: MAIN_REVISION_SOURCE,
          sourceId: "1",
          snapshot: snapshotOf([activeEntry(paragraphB, 0, "跨项目")]),
        }),
      ),
    ).rejects.toMatchObject({
      cause: { code: "23503", constraint: "paragraph_versions_paragraph_project_fk" },
    });

    await expect(
      database().db.transaction((tx) =>
        insertSnapshot(tx, {
          projectId: projectA,
          sourceType: MAIN_REVISION_SOURCE,
          sourceId: "1",
          snapshot: snapshotOf([activeEntry(`${projectA}-missing`, 0, "不存在")]),
        }),
      ),
    ).rejects.toMatchObject({ cause: { code: "23503" } });

    const rows = await listBySource(database().db, {
      projectId: projectA,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: "1",
    });
    expect(rows).toHaveLength(0);

    const project = await getProjectById(database().db, projectA);
    expect(project?.mainRevisionSeq).toBe(0);
  });
});
