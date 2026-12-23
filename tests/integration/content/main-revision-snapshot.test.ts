import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import {
  MAIN_ADVANCED,
  MAIN_REVISION_SOURCE,
  allocateParagraphIds,
  appendMainRevisionWithSnapshot,
  findRevisionByToken,
  getProjectById,
  listByParagraph,
  listBySource,
  listRecentMainRevisions,
} from "@server/repositories";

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
} from "./support";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("主干版本与内容快照同事务写入（02 §2.1.5 / 02 §2.1.2）", () => {
  const prefix = createContentPrefix("main-revision");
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

  it("版本行、内容行与项目指针同事务落库，seq / version_no 连续且可完整读回", async () => {
    const projectId = `${prefix}-project`;
    await seedContentProject(database().db, projectId);
    const allocated = await database().db.transaction((tx) =>
      allocateParagraphIds(tx, { projectId, count: 2 }),
    );
    const [first, second] = allocated;
    if (first === undefined || second === undefined) {
      throw new Error("段落 ID 分配失败");
    }

    const initialToken = `${projectId}-token-0`;
    const tokenOne = `${projectId}-token-1`;
    const firstAppend = await database().db.transaction((tx) =>
      appendMainRevisionWithSnapshot(tx, {
        projectId,
        expectedSeq: 0,
        expectedToken: initialToken,
        nextToken: tokenOne,
        snapshot: snapshotOf([activeEntry(first, 0, "一"), activeEntry(second, 1, "二")]),
      }),
    );
    expect(firstAppend.ok).toBe(true);
    if (!firstAppend.ok) {
      throw new Error("首版主干追加失败");
    }
    expect(firstAppend.value).toMatchObject({
      projectId,
      seq: 1,
      versionNo: 1,
      token: tokenOne,
    });

    const versionOne = await listBySource(database().db, {
      projectId,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: "1",
    });
    expect(positionsOf(versionOne)).toEqual([0, 1]);
    expect(versionOne.map((row) => row.paragraphId)).toEqual([first, second]);
    expect(versionOne.map((row) => row.content)).toEqual(["一", "二"]);
    expect(versionOne.every((row) => row.isTombstone === false)).toBe(true);
    expect(versionOne.every((row) => row.contentHash.length === 64)).toBe(true);

    const pointerAfterFirst = await getProjectById(database().db, projectId);
    expect(pointerAfterFirst?.mainRevisionSeq).toBe(1);
    expect(pointerAfterFirst?.mainRevisionToken).toBe(tokenOne);

    const found = await findRevisionByToken(database().db, tokenOne);
    expect(found).toMatchObject({ projectId, seq: 1, versionNo: 1, token: tokenOne });
    expect(await findRevisionByToken(database().db, `${projectId}-missing`)).toBeNull();

    const [third] = await database().db.transaction((tx) =>
      allocateParagraphIds(tx, { projectId, count: 1 }),
    );
    if (third === undefined) {
      throw new Error("新段落 ID 分配失败");
    }
    const tokenTwo = `${projectId}-token-2`;
    const secondAppend = await database().db.transaction((tx) =>
      appendMainRevisionWithSnapshot(tx, {
        projectId,
        expectedSeq: 1,
        expectedToken: tokenOne,
        nextToken: tokenTwo,
        snapshot: snapshotOf([
          activeEntry(first, 0, "一改"),
          activeEntry(second, 1, "二"),
          activeEntry(third, 2, "三"),
        ]),
      }),
    );
    expect(secondAppend.ok).toBe(true);
    if (!secondAppend.ok) {
      throw new Error("第二版主干追加失败");
    }
    expect(secondAppend.value).toMatchObject({ seq: 2, versionNo: 2, token: tokenTwo });

    const versionTwo = await listBySource(database().db, {
      projectId,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: "2",
    });
    expect(positionsOf(versionTwo)).toEqual([0, 1, 2]);
    expect(versionTwo.map((row) => row.content)).toEqual(["一改", "二", "三"]);

    const versionOneAgain = await listBySource(database().db, {
      projectId,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: "1",
    });
    expect(versionOneAgain).toEqual(versionOne);

    const recent = await listRecentMainRevisions(database().db, { projectId, limit: 10 });
    expect(recent.map((row) => row.seq)).toEqual([2, 1]);
    expect(recent.map((row) => row.versionNo)).toEqual([2, 1]);
    const ascending = [...recent].reverse();
    expect(ascending.map((row) => row.seq)).toEqual([1, 2]);
    expect(ascending.map((row) => row.versionNo)).toEqual([1, 2]);

    const history = await listByParagraph(database().db, {
      projectId,
      paragraphId: first,
      sourceType: MAIN_REVISION_SOURCE,
    });
    expect(history.map((row) => row.sourceId)).toEqual(["1", "2"]);
    expect(history.map((row) => row.content)).toEqual(["一", "一改"]);

    const stale = await database().db.transaction((tx) =>
      appendMainRevisionWithSnapshot(tx, {
        projectId,
        expectedSeq: 2,
        expectedToken: tokenOne,
        nextToken: `${projectId}-token-3`,
        snapshot: snapshotOf([activeEntry(first, 0, "不应落库")]),
      }),
    );
    expect(stale).toMatchObject({
      ok: false,
      code: MAIN_ADVANCED,
      currentMainRevisionToken: tokenTwo,
    });
    const versionThree = await listBySource(database().db, {
      projectId,
      sourceType: MAIN_REVISION_SOURCE,
      sourceId: "3",
    });
    expect(versionThree).toHaveLength(0);
    const pointerAfterStale = await getProjectById(database().db, projectId);
    expect(pointerAfterStale?.mainRevisionSeq).toBe(2);
    expect(pointerAfterStale?.mainRevisionToken).toBe(tokenTwo);
  });
});
