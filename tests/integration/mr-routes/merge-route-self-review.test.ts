import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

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
  STATUS_APPROVED_SELF,
  STATUS_MERGED,
  acquireContentSerializationLock,
  activeEntry,
  allocateParagraphs,
  authFor,
  cleanupMrRoutePrefix,
  createMrRoutePrefix,
  expectSuccessHeaders,
  installRouteRuntime,
  mainRevisionRows,
  mrRow,
  paramsOf,
  projectPointer,
  readJsonRecord,
  seedBranchCommit,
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
