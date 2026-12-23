import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { ERROR_CODES } from "@server/http";
import { closeServiceDatabase } from "@server/services";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { POST as mergeMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/merge/route";

import {
  acquireSerializationLock,
  connectTestDatabase,
  probeDatabase,
  reportSkip,
} from "../support/database";
import {
  MERGE_KEYS,
  STATUS_APPROVED_CONFLICTED,
  STATUS_APPROVED_PENDING_MERGE,
  STATUS_APPROVED_SELF,
  STATUS_CLOSED,
  STATUS_MERGED,
  acquireContentSerializationLock,
  activeEntry,
  allocateParagraphs,
  authFor,
  cleanupMrRoutePrefix,
  createMrRoutePrefix,
  expectRouteError,
  expectSuccessHeaders,
  installRouteRuntime,
  mainRevisionRows,
  mrRow,
  paramsOf,
  projectPointer,
  readJsonRecord,
  seedBranchCommit,
  seedMainRevision,
  seedMr,
  seedScenario,
  snapshotOf,
  sortedKeys,
  writeRequest,
  type AuthHeaders,
  type MrScenario,
} from "./support";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

let counter = 0;
function nextRid(prefix: string, label: string): string {
  counter += 1;
  return `${prefix}-rid-${label}-${counter}`;
}

suite("MR 写路由：合并 T10 / T11", () => {
  const prefixes: string[] = [];
  let handle: DatabaseHandle | undefined;
  let context: ReturnType<typeof installRouteRuntime> | undefined;
  let releaseContent: (() => Promise<void>) | undefined;
  let releasePrefix: (() => Promise<void>) | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  function runtime(): ReturnType<typeof installRouteRuntime> {
    if (context === undefined) {
      throw new Error("写路由运行时未装配");
    }
    return context;
  }

  async function seed(
    label: string,
    options: Parameters<typeof seedScenario>[2] = {},
  ): Promise<MrScenario> {
    const prefix = createMrRoutePrefix(label);
    prefixes.push(prefix);
    return seedScenario(database().db, prefix, options);
  }

  function postMerge(
    fixture: MrScenario,
    mrId: string,
    auth: AuthHeaders,
    body: unknown | undefined,
    requestId: string,
  ): Promise<Response> {
    return mergeMrRoute(
      writeRequest({
        method: "POST",
        path: `/api/projects/${encodeURIComponent(fixture.slug)}/merge-requests/${encodeURIComponent(mrId)}/merge`,
        requestId,
        auth,
        ...(body === undefined ? {} : { body }),
      }),
      paramsOf({ slug: fixture.slug, mrId }),
    );
  }

  async function seedMergeReady(
    label: string,
    mainMode: "none" | "advanced-disjoint" | "advanced-conflict",
  ): Promise<{
    readonly fixture: MrScenario;
    readonly mrId: string;
    readonly token1: string;
    readonly token2: string;
    readonly p1: string;
    readonly p2: string;
  }> {
    const db = database().db;
    const fixture = await seed(label);
    const [p1, p2] = await allocateParagraphs(db, fixture.projectId, 2);
    if (p1 === undefined || p2 === undefined) {
      throw new Error("段落 ID 分配失败");
    }
    const token1 = `${fixture.prefix}-token-1`;
    const token2 = `${fixture.prefix}-token-2`;
    await seedMainRevision(db, {
      projectId: fixture.projectId,
      seq: 1,
      token: token1,
      snapshot: snapshotOf([activeEntry(p1, 0, "基线一"), activeEntry(p2, 1, "基线二")]),
    });
    const commitId = `${fixture.prefix}-commit-1`;
    await seedBranchCommit(db, {
      projectId: fixture.projectId,
      branchId: fixture.branchId,
      commitId,
      seq: 1,
      snapshot: snapshotOf([activeEntry(p1, 0, "分支一"), activeEntry(p2, 1, "基线二")]),
    });
    if (mainMode !== "none") {
      await seedMainRevision(db, {
        projectId: fixture.projectId,
        seq: 2,
        token: token2,
        snapshot: snapshotOf(
          mainMode === "advanced-conflict"
            ? [activeEntry(p1, 0, "主干一"), activeEntry(p2, 1, "基线二")]
            : [activeEntry(p1, 0, "基线一"), activeEntry(p2, 1, "主干改二")],
        ),
      });
    }
    const mrId = `${fixture.prefix}-mr`;
    await seedMr(db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_APPROVED_PENDING_MERGE,
      roundNumber: 1,
      assigneeId: fixture.reviewerId,
      approvedBaseToken: token1,
      baseRevisionInternal: "1",
      headRevisionInternal: commitId,
    });
    return { fixture, mrId, token1, token2, p1, p2 };
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    releaseContent = await acquireContentSerializationLock(handle);
    releasePrefix = await acquireSerializationLock(handle);
    context = installRouteRuntime(database().db);
  }, 30_000);

  afterAll(async () => {
    setAuthRuntime(null);
    if (handle !== undefined) {
      for (const prefix of prefixes) {
        await cleanupMrRoutePrefix(handle, prefix);
      }
      await releasePrefix?.();
      await releaseContent?.();
      await handle.pool.end();
    }
    await closeServiceDatabase();
  }, 60_000);

  it("T10 合并成功：响应键集、版本号与主指针推进，幂等重放返回同形结果", async () => {
    const { fixture, mrId, token1, p1 } = await seedMergeReady("merge-ok", "none");
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const clientRequestId = `${fixture.prefix}-merge-request-1`;
    const body = { expected_main_revision_token: token1, client_request_id: clientRequestId };

    const rid = nextRid(fixture.prefix, "merge-ok");
    const response = await postMerge(fixture, mrId, ownerAuth, body, rid);
    expectSuccessHeaders(response, rid);
    expect(response.status).toBe(200);
    const payload = await readJsonRecord(response);
    expect(sortedKeys(payload)).toEqual(MERGE_KEYS);
    expect(payload["status"]).toBe(STATUS_MERGED);
    expect(payload["version_no"]).toBe(2);
    expect(typeof payload["main_revision_token"]).toBe("string");
    expect(payload["main_revision_token"]).not.toBe(token1);
    const snapshot = payload["merge_snapshot"] as Record<string, unknown>;
    expect(sortedKeys(snapshot)).toEqual([
      "main_revision_seq",
      "main_revision_token",
      "merged_at",
      "paragraph_ids",
      "version_no",
    ]);
    expect(snapshot["version_no"]).toBe(2);
    expect(snapshot["version_no"]).toBe(payload["version_no"]);
    expect(snapshot["main_revision_token"]).toBe(payload["main_revision_token"]);
    expect(snapshot["main_revision_seq"]).toBe(2);
    expect(snapshot["paragraph_ids"]).toEqual([p1]);
    expect(typeof snapshot["merged_at"]).toBe("string");
    expect(Number.isNaN(Date.parse(String(snapshot["merged_at"])))).toBe(false);

    const db = database().db;
    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(STATUS_MERGED);
    expect(await projectPointer(db, fixture.projectId)).toEqual({
      seq: 2,
      token: payload["main_revision_token"],
    });
    const revisionsAfterFirst = await mainRevisionRows(db, fixture.projectId);
    expect(revisionsAfterFirst.map((item) => item.seq).sort()).toEqual([1, 2]);

    const replayRid = nextRid(fixture.prefix, "merge-replay");
    const replay = await postMerge(fixture, mrId, ownerAuth, body, replayRid);
    expectSuccessHeaders(replay, replayRid);
    expect(replay.status).toBe(200);
    const replayPayload = await readJsonRecord(replay);
    expect(replayPayload).toEqual(payload);
    expect((await mainRevisionRows(db, fixture.projectId)).length).toBe(2);
    expect(await projectPointer(db, fixture.projectId)).toEqual({
      seq: 2,
      token: payload["main_revision_token"],
    });
  });

  it("缺 expected_main_revision_token 返回 400 missing_revision，不写主干", async () => {
    const fixture = await seed("merge-missing");
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const mrId = `${fixture.prefix}-mr`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_APPROVED_PENDING_MERGE,
      assigneeId: fixture.reviewerId,
      approvedBaseToken: fixture.initialMainToken,
    });

    const rid = nextRid(fixture.prefix, "merge-missing");
    const response = await postMerge(
      fixture,
      mrId,
      ownerAuth,
      { client_request_id: `${fixture.prefix}-req` },
      rid,
    );
    await expectRouteError(response, 400, ERROR_CODES.missing_revision, rid);

    const noBodyRid = nextRid(fixture.prefix, "merge-no-body");
    const noBody = await postMerge(fixture, mrId, ownerAuth, undefined, noBodyRid);
    await expectRouteError(noBody, 400, ERROR_CODES.missing_revision, noBodyRid);

    expect((await mrRow(database().db, mrId))?.status).toBe(STATUS_APPROVED_PENDING_MERGE);
    expect(await mainRevisionRows(database().db, fixture.projectId)).toEqual([]);
  });

  it("锚点落后且无交集：409 main_advanced 附 current_main_revision_token，只刷新锚点", async () => {
    const { fixture, mrId, token2 } = await seedMergeReady("merge-advanced", "advanced-disjoint");
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const rid = nextRid(fixture.prefix, "merge-advanced");
    const response = await postMerge(
      fixture,
      mrId,
      ownerAuth,
      { expected_main_revision_token: token2, client_request_id: `${fixture.prefix}-req` },
      rid,
    );
    await expectRouteError(response, 409, ERROR_CODES.main_advanced, rid, {
      withCurrentMainRevisionToken: true,
      currentMainRevisionToken: token2,
    });

    const db = database().db;
    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(STATUS_APPROVED_PENDING_MERGE);
    expect(row?.roundNumber).toBe(1);
    expect(row?.approvedBaseToken).toBe(token2);
    expect(await projectPointer(db, fixture.projectId)).toEqual({ seq: 2, token: token2 });
    expect((await mainRevisionRows(db, fixture.projectId)).length).toBe(2);
  });

  it("锚点落后且有交集：409 conflict_detected，MR 迁 approved_conflicted", async () => {
    const { fixture, mrId, token1, token2 } = await seedMergeReady(
      "merge-conflict",
      "advanced-conflict",
    );
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const rid = nextRid(fixture.prefix, "merge-conflict");
    const response = await postMerge(
      fixture,
      mrId,
      ownerAuth,
      { expected_main_revision_token: token2, client_request_id: `${fixture.prefix}-req` },
      rid,
    );
    await expectRouteError(response, 409, ERROR_CODES.conflict_detected, rid);

    const db = database().db;
    const row = await mrRow(db, mrId);
    expect(row?.status).toBe(STATUS_APPROVED_CONFLICTED);
    expect(row?.roundNumber).toBe(1);
    expect(row?.approvedBaseToken).toBe(token1);
    expect(await projectPointer(db, fixture.projectId)).toEqual({ seq: 2, token: token2 });
    expect((await mainRevisionRows(db, fixture.projectId)).length).toBe(2);
  });

  it("合并拒绝：越权 403、不可见 404、终态 409 invalid_transition", async () => {
    const { fixture, mrId, token1 } = await seedMergeReady("merge-denied", "none");
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const authorAuth = await authFor(runtime(), fixture.authorId);
    const outsiderAuth = await authFor(runtime(), fixture.outsiderId);
    const validBody = {
      expected_main_revision_token: token1,
      client_request_id: `${fixture.prefix}-req-1`,
    };

    const forbiddenRid = nextRid(fixture.prefix, "merge-forbidden");
    const forbidden = await postMerge(fixture, mrId, authorAuth, validBody, forbiddenRid);
    await expectRouteError(forbidden, 403, ERROR_CODES.forbidden, forbiddenRid);

    const outsiderRid = nextRid(fixture.prefix, "merge-outsider");
    const outsider = await postMerge(fixture, mrId, outsiderAuth, validBody, outsiderRid);
    await expectRouteError(outsider, 404, ERROR_CODES.not_found, outsiderRid);

    const missingRid = nextRid(fixture.prefix, "merge-missing-mr");
    const missing = await postMerge(
      fixture,
      `${fixture.prefix}-missing-mr`,
      ownerAuth,
      validBody,
      missingRid,
    );
    await expectRouteError(missing, 404, ERROR_CODES.not_found, missingRid);

    const closedId = `${fixture.prefix}-mr-closed`;
    await seedMr(database().db, {
      id: closedId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_CLOSED,
      assigneeId: fixture.reviewerId,
    });
    const closedRid = nextRid(fixture.prefix, "merge-closed");
    const closed = await postMerge(
      fixture,
      closedId,
      ownerAuth,
      { expected_main_revision_token: token1, client_request_id: `${fixture.prefix}-req-2` },
      closedRid,
    );
    await expectRouteError(closed, 409, ERROR_CODES.invalid_transition, closedRid, {
      status: STATUS_CLOSED,
    });
  });

  it("T11 自审合并：approved_self 合并成功并写首个主干版本", async () => {
    const db = database().db;
    const fixture = await seed("merge-self", { solo: true });
    const [p1] = await allocateParagraphs(db, fixture.projectId, 1);
    if (p1 === undefined) {
      throw new Error("段落 ID 分配失败");
    }
    const commitId = `${fixture.prefix}-commit-1`;
    await seedBranchCommit(db, {
      projectId: fixture.projectId,
      branchId: fixture.branchId,
      commitId,
      seq: 1,
      snapshot: snapshotOf([activeEntry(p1, 0, "自审段落")]),
    });
    const mrId = `${fixture.prefix}-mr`;
    await seedMr(db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.ownerId,
      branchId: fixture.branchId,
      status: STATUS_APPROVED_SELF,
      assigneeId: null,
      approvedBaseToken: fixture.initialMainToken,
      wasSelfReview: true,
      headRevisionInternal: commitId,
    });
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const rid = nextRid(fixture.prefix, "merge-self");
    const response = await postMerge(
      fixture,
      mrId,
      ownerAuth,
      {
        expected_main_revision_token: fixture.initialMainToken,
        client_request_id: `${fixture.prefix}-req`,
      },
      rid,
    );
    expectSuccessHeaders(response, rid);
    expect(response.status).toBe(200);
    const payload = await readJsonRecord(response);
    expect(sortedKeys(payload)).toEqual(MERGE_KEYS);
    expect(payload["status"]).toBe(STATUS_MERGED);
    expect(payload["version_no"]).toBe(1);
    const snapshot = payload["merge_snapshot"] as Record<string, unknown>;
    expect(snapshot["version_no"]).toBe(1);
    expect(snapshot["main_revision_seq"]).toBe(1);
    expect(snapshot["paragraph_ids"]).toEqual([p1]);
    expect(snapshot["main_revision_token"]).toBe(payload["main_revision_token"]);

    expect((await mrRow(db, mrId))?.status).toBe(STATUS_MERGED);
    const revisions = await mainRevisionRows(db, fixture.projectId);
    expect(revisions.map((item) => item.seq)).toEqual([1]);
    expect(await projectPointer(db, fixture.projectId)).toEqual({
      seq: 1,
      token: payload["main_revision_token"],
    });
  });
});
