/**
 * 冲突面板双视图集成测试（01 §5、01 §6 不变量 5、02 §9、02 §10、02 §2.1.7、05 §3 #6）。
 *
 * 覆盖：权限矩阵与越权 404、归档 410、非 approved_conflicted 404、三快照交集/空交集/多段冲突、
 * 全量 vs 受限历史字段差异、递归禁键扫描与受限版键集白名单。造数用唯一前缀并清理。
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DatabaseHandle } from "@db/client";
import {
  mainRevisions,
  mergeRequestCollaborators,
  mergeRequestRounds,
  mergeRequests,
  projectMembers,
  projects,
  users,
} from "@db/schema";
import type { ContentSnapshot } from "@server/domain/content-snapshot";
import { ERROR_CODES, HttpBoundaryError, errorHttpStatus } from "@server/http";
import {
  APPROVED_CONFLICTED,
  APPROVED_PENDING_MERGE,
  AUTHOR_ROLE,
  MERGED,
  type MrStatus,
} from "@server/repositories";
import type { Database } from "@server/repositories";
import { getConflictPanelForAuthor, getConflictPanelForOwner } from "@server/services";
import {
  AUTHOR_RESTRICTED_FORBIDDEN_KEYS,
  findForbiddenKeysDeep,
} from "@server/services/conflicts";
import {
  acquireContentSerializationLock,
  activeEntry,
  addProjectMember,
  allocateParagraphs,
  cleanupMergePrefix,
  createMergePrefix,
  seedBranchCommit,
  seedMainRevision,
  seedMergeMr,
  seedMergeScenario,
  snapshotOf,
  tombstoneEntry,
} from "../commands-merge/support";
import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";
const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;
const BASE_TIME = new Date("2026-01-01T00:00:00.000Z");
const REV1_TIME = new Date("2026-01-01T23:59:00.000Z");
const REV2_TIME = new Date("2026-01-02T00:01:00.000Z");
const at = (seconds: number): Date => new Date(BASE_TIME.getTime() + seconds * 1000);
type ContentKind = "intersection" | "disjoint" | "multi";
type TripleText = readonly [string, string, string];
type ContentPattern = {
  base: TripleText;
  current: TripleText;
  head: TripleText;
  tombstone?: number;
};
const PATTERNS: Record<ContentKind, ContentPattern> = {
  intersection: { base: ["b0", "b1", "b2"], current: ["m0", "b1", "m2"], head: ["h0", "b1", "b2"] },
  disjoint: { base: ["b0", "b1", "b2"], current: ["b0", "m1", "b2"], head: ["h0", "b1", "h2"] },
  multi: {
    base: ["b0", "b1", "b2"],
    current: ["m0", "b1", ""],
    head: ["h0", "b1", "h2"],
    tombstone: 2,
  },
};
const snapshotFor = (ids: TripleText, texts: TripleText, tombstone?: number): ContentSnapshot =>
  snapshotOf(
    texts.map((content, index) => {
      const id = ids[index];
      if (id === undefined) {
        throw new Error("段落索引越界");
      }
      return index === tombstone ? tombstoneEntry(id, index) : activeEntry(id, index, content);
    }),
  );
async function seedScenario(
  db: Database,
  prefix: string,
  options: { kind: ContentKind; archived?: boolean; withSources?: boolean },
) {
  const core = await seedMergeScenario(db, prefix);
  const { projectId, authorId, branchId, ownerId, reviewerId } = core;
  const collaboratorId = `${prefix}-user-collab`;
  const removedUserId = `${prefix}-user-removed`;
  await db.insert(users).values(
    [collaboratorId, removedUserId].map((id) => ({
      id,
      emailNormalized: `${id}@example.test`,
      passwordHash: "argon2id$test",
      displayName: id,
      emailVerifiedAt: BASE_TIME,
    })),
  );
  await addProjectMember(db, projectId, core.owner2Id, AUTHOR_ROLE);
  await addProjectMember(db, projectId, collaboratorId, AUTHOR_ROLE);
  await db.insert(projectMembers).values({
    projectId,
    userId: removedUserId,
    role: AUTHOR_ROLE,
    joinedAt: at(5),
    removedAt: at(40),
  });
  if (options.archived === true) {
    await db
      .update(projects)
      .set({ archivedAt: at(50) })
      .where(eq(projects.id, projectId));
  }
  const [p0, p1, p2] = await allocateParagraphs(db, projectId, 3);
  if (p0 === undefined || p1 === undefined || p2 === undefined) {
    throw new Error("段落 ID 分配失败");
  }
  const idsTuple: TripleText = [p0, p1, p2];
  const pattern = PATTERNS[options.kind];
  const baseToken = `${prefix}-token-1`;
  const currentToken = `${prefix}-token-2`;
  const commitId = `${prefix}-commit-1`;
  const baseSnap = snapshotFor(idsTuple, pattern.base);
  const headSnap = snapshotFor(idsTuple, pattern.head);
  const currentSnap = snapshotFor(idsTuple, pattern.current, pattern.tombstone);
  await seedMainRevision(db, { projectId, seq: 1, token: baseToken, snapshot: baseSnap });
  await seedBranchCommit(db, { projectId, branchId, commitId, seq: 1, snapshot: headSnap });
  await seedMainRevision(db, { projectId, seq: 2, token: currentToken, snapshot: currentSnap });
  const setRevDate = (seq: number, createdAt: Date) =>
    db
      .update(mainRevisions)
      .set({ createdAt })
      .where(and(eq(mainRevisions.projectId, projectId), eq(mainRevisions.seq, seq)));
  await setRevDate(1, REV1_TIME);
  await setRevDate(2, REV2_TIME);
  const mrId = `${prefix}-mr`;
  const pendingMrId = `${prefix}-mr-pending`;
  const mrRow = (id: string, status: MrStatus) => ({
    id,
    projectId,
    authorId,
    branchId,
    status,
    roundNumber: 1,
    assigneeId: reviewerId,
    approvedBaseToken: baseToken,
    baseRevisionInternal: "1",
    headRevisionInternal: commitId,
  });
  await seedMergeMr(db, mrRow(mrId, APPROVED_CONFLICTED));
  await seedMergeMr(db, mrRow(pendingMrId, APPROVED_PENDING_MERGE));
  await db
    .insert(mergeRequestCollaborators)
    .values({ mrId, userId: collaboratorId, createdAt: at(32) });
  let sourceMrId1: string | null = null;
  let sourceMrId2: string | null = null;
  if (options.withSources === true) {
    sourceMrId1 = `${prefix}-mr-source-1`;
    sourceMrId2 = `${prefix}-mr-source-2`;
    const source = (id: string, seq: number, token: string, offset: number) => ({
      id,
      projectId,
      authorId,
      branchId,
      status: MERGED,
      mergeSnapshot: {
        versionNo: seq,
        mainRevisionSeq: seq,
        mainRevisionToken: token,
        mergedAt: at(offset).toISOString(),
        paragraphIds: [p0, p1, p2],
      },
    });
    await seedMergeMr(db, source(sourceMrId1, 1, baseToken, 11));
    await seedMergeMr(db, source(sourceMrId2, 2, currentToken, 21));
  }
  return {
    ...core,
    ownerId,
    collaboratorId,
    otherAuthorId: core.owner2Id,
    removedUserId,
    mrId,
    pendingMrId,
    p0,
    p1,
    p2,
    sourceMrId1,
    sourceMrId2,
  };
}
type PanelScenario = Awaited<ReturnType<typeof seedScenario>>;
async function rejection(run: () => Promise<unknown>): Promise<{ code: string; status: number }> {
  try {
    await run();
  } catch (error) {
    if (error instanceof HttpBoundaryError) {
      return { code: error.code, status: errorHttpStatus(error.code) };
    }
    throw error;
  }
  throw new Error("期望抛出 HttpBoundaryError，但调用成功返回");
}
async function expect404(run: () => Promise<unknown>): Promise<void> {
  expect(await rejection(run)).toEqual({ code: ERROR_CODES.not_found, status: 404 });
}
suite("冲突面板双视图：权限、快照交集与键集隔离", () => {
  const prefixes = {
    intersection: createMergePrefix("panel-intersection"),
    disjoint: createMergePrefix("panel-disjoint"),
    multi: createMergePrefix("panel-multi"),
    archived: createMergePrefix("panel-archived"),
    removed: createMergePrefix("panel-removed"),
    t7Direct: createMergePrefix("panel-t7-direct"),
    fallback: createMergePrefix("panel-fallback"),
  };
  let handle: DatabaseHandle | undefined;
  let release: (() => Promise<void>) | undefined;
  let intersection: PanelScenario;
  let disjoint: PanelScenario;
  let multi: PanelScenario;
  let archived: PanelScenario;
  let removed: PanelScenario;
  let t7Direct: PanelScenario;
  let fallback: PanelScenario;
  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }
  const deps = () => ({ executor: database().db });
  const ownerPanel = (s: PanelScenario, actorId: string | null, mrId = s.mrId) =>
    getConflictPanelForOwner(actorId, s.projectId, mrId, deps());
  const authorPanel = (s: PanelScenario, actorId: string | null, mrId = s.mrId) =>
    getConflictPanelForAuthor(actorId, s.projectId, mrId, deps());
  beforeAll(async () => {
    const opened = connectTestDatabase(probe.available ? probe.url : "");
    handle = opened;
    release = await acquireContentSerializationLock(opened);
    await Promise.all(Object.values(prefixes).map((prefix) => cleanupMergePrefix(opened, prefix)));
    const db = database().db;
    intersection = await seedScenario(db, prefixes.intersection, {
      kind: "intersection",
      withSources: true,
    });
    disjoint = await seedScenario(db, prefixes.disjoint, { kind: "disjoint" });
    multi = await seedScenario(db, prefixes.multi, { kind: "multi" });
    archived = await seedScenario(db, prefixes.archived, { kind: "intersection", archived: true });
    removed = await seedScenario(db, prefixes.removed, { kind: "intersection" });
    t7Direct = await seedScenario(db, prefixes.t7Direct, { kind: "intersection" });
    fallback = await seedScenario(db, prefixes.fallback, { kind: "intersection" });
  }, 60_000);
  afterAll(async () => {
    if (handle !== undefined) {
      for (const prefix of Object.values(prefixes)) {
        await cleanupMergePrefix(handle, prefix);
      }
      await release?.();
      await handle.pool.end();
    }
  }, 60_000);
  it("主编全量可达、发起人受限可达，值、键集与历史字段差异精确匹配", async () => {
    const s = intersection;
    const owner = await ownerPanel(s, s.ownerId);
    expect(owner).toEqual({
      scope: "owner_full",
      conflict_segments: [
        { paragraph_id: s.p0, main_content: "m0", branch_content: "h0", anchor: 0 },
      ],
      competing_mr_ids: [],
      queue_position: null,
      other_conflicts: [],
      segment_owners: [],
      main_history: [
        { version_no: 1, date_utc: "2026-01-01", source_mr_id: s.sourceMrId1 },
        { version_no: 2, date_utc: "2026-01-02", source_mr_id: s.sourceMrId2 },
      ],
      resubmit_action: false,
    });
    const author = await authorPanel(s, s.authorId);
    expect(author).toEqual({
      conflict_segments: [
        { paragraph_id: s.p0, main_content: "m0", branch_content: "h0", anchor: 0 },
      ],
      main_history: [
        { version_no: 1, date_utc: "2026-01-01" },
        { version_no: 2, date_utc: "2026-01-02" },
      ],
      resubmit_action: true,
    });
    expect(Object.keys(author).sort()).toEqual([
      "conflict_segments",
      "main_history",
      "resubmit_action",
    ]);
    expect(findForbiddenKeysDeep(author, AUTHOR_RESTRICTED_FORBIDDEN_KEYS)).toEqual([]);
    const serialized = JSON.stringify(author);
    for (const marker of [
      s.ownerId,
      s.reviewerId,
      s.collaboratorId,
      s.sourceMrId1,
      s.sourceMrId2,
    ]) {
      expect(serialized).not.toContain(marker);
    }
  });
  it("越权身份一律 404：审稿人 / 协作者 / 非成员 / 未登录 / 已移除成员 / 角色错配", async () => {
    for (const actorId of [
      intersection.otherAuthorId,
      intersection.outsiderId,
      intersection.removedUserId,
      null,
    ]) {
      await expect404(() => ownerPanel(intersection, actorId));
      await expect404(() => authorPanel(intersection, actorId));
    }
    for (const actorId of [
      intersection.reviewerId,
      intersection.collaboratorId,
      intersection.authorId,
    ]) {
      await expect404(() => ownerPanel(intersection, actorId));
    }
    for (const actorId of [
      intersection.ownerId,
      intersection.reviewerId,
      intersection.collaboratorId,
    ]) {
      await expect404(() => authorPanel(intersection, actorId));
    }
    await expect404(() =>
      ownerPanel(intersection, intersection.ownerId, `${intersection.prefix}-missing-mr`),
    );
  });

  it("非 approved_conflicted 状态按资源不存在返 404", async () => {
    await expect404(() => ownerPanel(intersection, intersection.ownerId, intersection.pendingMrId));
    await expect404(() =>
      authorPanel(intersection, intersection.authorId, intersection.pendingMrId),
    );
  });

  it("已解派审稿人 / 已移出协作者 / 已移除作者 404（不变量 5），主编仍可见", async () => {
    const s = removed;
    await expect404(() => ownerPanel(s, s.reviewerId));
    await expect404(() => authorPanel(s, s.reviewerId));
    await expect404(() => ownerPanel(s, s.collaboratorId));
    const db = database().db;
    await db.update(mergeRequests).set({ assigneeId: null }).where(eq(mergeRequests.id, s.mrId));
    await expect404(() => ownerPanel(s, s.reviewerId));
    await db
      .delete(mergeRequestCollaborators)
      .where(
        and(
          eq(mergeRequestCollaborators.mrId, s.mrId),
          eq(mergeRequestCollaborators.userId, s.collaboratorId),
        ),
      );
    await expect404(() => ownerPanel(s, s.collaboratorId));
    await db
      .update(projectMembers)
      .set({ removedAt: at(60) })
      .where(and(eq(projectMembers.projectId, s.projectId), eq(projectMembers.userId, s.authorId)));
    await expect404(() => ownerPanel(s, s.authorId));
    await expect404(() => authorPanel(s, s.authorId));
    expect((await ownerPanel(s, s.ownerId)).conflict_segments).toHaveLength(1);
  });

  it("三快照交集：无交集为空数组，多段冲突按 position 升序且主干墓碑内容为空串", async () => {
    expect((await ownerPanel(disjoint, disjoint.ownerId)).conflict_segments).toEqual([]);
    expect((await authorPanel(disjoint, disjoint.authorId)).conflict_segments).toEqual([]);
    const expected = [
      { paragraph_id: multi.p0, main_content: "m0", branch_content: "h0", anchor: 0 },
      { paragraph_id: multi.p2, main_content: "", branch_content: "h2", anchor: 2 },
    ];
    expect((await ownerPanel(multi, multi.ownerId)).conflict_segments).toEqual(expected);
    const multiAuthor = await authorPanel(multi, multi.authorId);
    expect(multiAuthor.conflict_segments).toEqual(expected);
    expect(findForbiddenKeysDeep(multiAuthor, AUTHOR_RESTRICTED_FORBIDDEN_KEYS)).toEqual([]);
  });

  it("T7 直接冲突：approved_base_token 为当前主干 token 时，面板基线取当前轮次轮次基线", async () => {
    const s = t7Direct;
    const db = database().db;
    const currentToken = `${s.prefix}-token-2`;
    await db
      .update(mergeRequests)
      .set({ approvedBaseToken: currentToken })
      .where(eq(mergeRequests.id, s.mrId));
    // 02 §2.1.7：T7 直接冲突时 approved_base_token 是当前主干 token，若面板只按 token 取 base 会得到空交集。
    const expected = [{ paragraph_id: s.p0, main_content: "m0", branch_content: "h0", anchor: 0 }];
    expect((await ownerPanel(s, s.ownerId)).conflict_segments).toEqual(expected);
    expect((await authorPanel(s, s.authorId)).conflict_segments).toEqual(expected);
  });

  it("轮次基线缺失或为空时回落 approved_base_token，两者均缺失保留现有兜底", async () => {
    const s = fallback;
    const db = database().db;
    const expectedFromApprovedToken = [
      { paragraph_id: s.p0, main_content: "m0", branch_content: "h0", anchor: 0 },
    ];
    const setRound = (baseRevisionInternal: string | null) =>
      db
        .update(mergeRequestRounds)
        .set({ baseRevisionInternal })
        .where(and(eq(mergeRequestRounds.mrId, s.mrId), eq(mergeRequestRounds.roundNumber, 1)));
    await setRound(null);
    expect((await ownerPanel(s, s.ownerId)).conflict_segments).toEqual(expectedFromApprovedToken);
    await setRound("");
    expect((await ownerPanel(s, s.ownerId)).conflict_segments).toEqual(expectedFromApprovedToken);
    await db
      .update(mergeRequests)
      .set({ approvedBaseToken: null })
      .where(eq(mergeRequests.id, s.mrId));
    expect((await ownerPanel(s, s.ownerId)).conflict_segments).toEqual([
      { paragraph_id: s.p0, main_content: "m0", branch_content: "h0", anchor: 0 },
      { paragraph_id: s.p1, main_content: "b1", branch_content: "b1", anchor: 1 },
      { paragraph_id: s.p2, main_content: "m2", branch_content: "b2", anchor: 2 },
    ]);
  });

  it("归档项目：可见主编 / 发起人 410 project_archived，不可见与角色错配 404", async () => {
    const s = archived;
    expect(await rejection(() => ownerPanel(s, s.ownerId))).toEqual({
      code: ERROR_CODES.project_archived,
      status: 410,
    });
    expect(await rejection(() => authorPanel(s, s.authorId))).toEqual({
      code: ERROR_CODES.project_archived,
      status: 410,
    });
    for (const actorId of [s.outsiderId, s.reviewerId, null]) {
      await expect404(() => ownerPanel(s, actorId));
      await expect404(() => authorPanel(s, actorId));
    }
    await expect404(() => ownerPanel(s, s.authorId));
    await expect404(() => authorPanel(s, s.ownerId));
  });
});
