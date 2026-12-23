import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import {
  MAIN_REVISION_SOURCE,
  allocateParagraphIds,
  insertSnapshot,
  listBySource,
} from "@server/repositories";

import { probeDatabase, reportSkip } from "../support/database";
import {
  acquireContentLock,
  activeEntry,
  cleanupContentPrefix,
  connectContentDatabase,
  createContentPrefix,
  seedContentProject,
  snapshotOf,
} from "./support";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

// 05 §3.2 C4：已写入的内容行不可变；UPDATE / DELETE 被触发器拒绝，两次读取结果一致。
suite("内容快照不可变（02 §2.1.6 / 05 §3.2 C4）", () => {
  const prefix = createContentPrefix("immutable");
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

  it("UPDATE content / UPDATE position / DELETE 均被拒绝，行内容与行数不变", async () => {
    const projectId = `${prefix}-project`;
    await seedContentProject(database().db, projectId);
    const paragraphIds = await database().db.transaction((tx) =>
      allocateParagraphIds(tx, { projectId, count: 2 }),
    );
    const first = paragraphIds[0];
    const second = paragraphIds[1];
    if (first === undefined || second === undefined) {
      throw new Error("段落 ID 分配不足");
    }

    await database().db.transaction((tx) =>
      insertSnapshot(tx, {
        projectId,
        sourceType: MAIN_REVISION_SOURCE,
        sourceId: "1",
        snapshot: snapshotOf([activeEntry(first, 0, "第一段"), activeEntry(second, 1, "第二段")]),
      }),
    );

    const key = { projectId, sourceType: MAIN_REVISION_SOURCE, sourceId: "1" };
    const before = await listBySource(database().db, key);
    expect(before).toHaveLength(2);
    const target = before[0];
    if (target === undefined) {
      throw new Error("快照未读到行");
    }

    await expect(
      database().pool.query(`update "public"."paragraph_versions" set content = $1 where id = $2`, [
        "被篡改",
        target.id,
      ]),
    ).rejects.toThrow(/只允许 INSERT/);
    await expect(
      database().pool.query(
        `update "public"."paragraph_versions" set position = 99 where id = $1`,
        [target.id],
      ),
    ).rejects.toThrow(/只允许 INSERT/);
    await expect(
      database().pool.query(`delete from "public"."paragraph_versions" where id = $1`, [target.id]),
    ).rejects.toThrow(/只允许 INSERT/);

    const afterFirst = await listBySource(database().db, key);
    const afterSecond = await listBySource(database().db, key);
    expect(afterFirst).toEqual(before);
    expect(afterSecond).toEqual(before);
    expect(afterFirst).toHaveLength(2);
    expect(afterFirst.map((row) => row.content)).toEqual(["第一段", "第二段"]);
  });

  it("数据库层拒绝非法 source_type 与负 position", async () => {
    const projectId = `${prefix}-checks`;
    await seedContentProject(database().db, projectId);
    const [paragraphId] = await database().db.transaction((tx) =>
      allocateParagraphIds(tx, { projectId, count: 1 }),
    );
    if (paragraphId === undefined) {
      throw new Error("段落 ID 分配失败");
    }

    await expect(
      database().pool.query(
        `insert into "public"."paragraph_versions"
           (id, project_id, paragraph_id, source_type, source_id, position, content, content_hash)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [`${projectId}-bad-type`, projectId, paragraphId, "unknown_source", "1", 0, "", ""],
      ),
    ).rejects.toMatchObject({ code: "23514" });

    await expect(
      database().pool.query(
        `insert into "public"."paragraph_versions"
           (id, project_id, paragraph_id, source_type, source_id, position, content, content_hash)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          `${projectId}-bad-position`,
          projectId,
          paragraphId,
          MAIN_REVISION_SOURCE,
          "1",
          -1,
          "",
          "",
        ],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });
});
