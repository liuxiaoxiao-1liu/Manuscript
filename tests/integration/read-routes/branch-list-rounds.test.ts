/**
 * 分支列表、项目设置、轮次对比的集成测试（05 §3.7 B1–B5；02 §3.1/§10/§11.1）。
 * 真实库、唯一前缀造数并清理；断言状态码、响应键集、可见性与投影。
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { paragraphVersions } from "@db/schema";
import type { DatabaseHandle } from "@db/client";
import { ERROR_CODES } from "@server/http";
import { closeServiceDatabase } from "@server/services";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { GET as getRoundsRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/rounds/route";
import { acquireContentLock } from "../content/support";
import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import { authFor, installWriteRuntime, type AuthHeaders } from "../write-routes/support";
import {
  PARAGRAPH_KEYS,
  atSeconds,
  ROUND_KEYS,
  cleanupPrefix,
  createPrefix,
  seedScenario,
  type Identity,
  type Scenario,
} from "./branch-list-settings-rounds-fixtures";
import {
  expectCommonHeaders,
  expectRouteError,
  getRequest,
  readJsonRecord,
  sortedKeys,
} from "./support";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("分支列表 / 项目设置 / 轮次对比：可见性、权限与投影", () => {
  const prefix = createPrefix("main");
  const archivedPrefix = createPrefix("archived");
  let handle: DatabaseHandle | undefined;
  let release: (() => Promise<void>) | undefined;
  let scenario: Scenario;
  let archived: Scenario;
  const authByUser = new Map<string, AuthHeaders>();
  const cookieByUser = new Map<string, string>();

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    release = await acquireContentLock(handle);
    await cleanupPrefix(handle, prefix);
    await cleanupPrefix(handle, archivedPrefix);
    scenario = await seedScenario(database().db, prefix);
    archived = await seedScenario(database().db, archivedPrefix, true);
    const context = installWriteRuntime(database().db);
    for (const s of [scenario, archived]) {
      for (const userId of Object.values(s.userId)) {
        const auth = await authFor(context, userId);
        authByUser.set(userId, auth);
        cookieByUser.set(userId, auth.cookie);
      }
    }
  }, 60_000);

  afterAll(async () => {
    setAuthRuntime(null);
    if (handle !== undefined) {
      await cleanupPrefix(handle, prefix);
      await cleanupPrefix(handle, archivedPrefix);
      await release?.();
      await handle.pool.end();
    }
    await closeServiceDatabase();
  }, 60_000);

  function roundsRequest(
    identity: Identity | null,
    slug: string,
    mrId: string,
    rid: string,
    from: Scenario = scenario,
  ): Promise<Response> {
    const cookie = identity === null ? undefined : cookieByUser.get(from.userId[identity]);
    return getRoundsRoute(
      getRequest(
        `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}/rounds`,
        rid,
        cookie,
      ),
      { params: Promise.resolve({ slug, mrId }) },
    );
  }

  it("B4/B5 轮次对比：键集、轮次升序、voided、段落快照不可变与可见性", async () => {
    for (const identity of ["owner", "author", "reviewer"] as const) {
      const rid = `rid-rounds-${identity}`;
      const response = await roundsRequest(identity, scenario.slug, scenario.mrAuthor, rid);
      expect(response.status).toBe(200);
      expectCommonHeaders(response, rid);
      const body = await readJsonRecord(response);
      expect(sortedKeys(body)).toEqual(["mr_id", "rounds"]);
      expect(body["mr_id"]).toBe(scenario.mrAuthor);
      const rounds = body["rounds"] as Array<Record<string, unknown>>;
      expect(rounds.map((round) => round["round_number"])).toEqual([1, 2]);
      for (const round of rounds) expect(sortedKeys(round)).toEqual(ROUND_KEYS);
      expect(rounds[0]?.["voided"]).toBe(true);
      expect(rounds[0]?.["voided_at"]).toBe(atSeconds(250).toISOString());
      expect(rounds[0]?.["paragraphs"]).toEqual([
        { paragraph_id: scenario.ids.p0, position: 0, content: "第一段" },
        { paragraph_id: scenario.ids.p1, position: 1, content: "第二段" },
      ]);
      expect(rounds[1]?.["voided"]).toBe(false);
      expect(rounds[1]?.["voided_at"]).toBeNull();
      expect(rounds[1]?.["paragraphs"]).toEqual([
        { paragraph_id: scenario.ids.p0, position: 0, content: "第一段改" },
        { paragraph_id: scenario.ids.p2, position: 2, content: "新段落" },
      ]);
      for (const round of rounds) {
        for (const paragraph of round["paragraphs"] as Array<Record<string, unknown>>) {
          expect(sortedKeys(paragraph)).toEqual(PARAGRAPH_KEYS);
        }
      }
    }
    for (const identity of ["collab", "other", "outsider", null] as const) {
      const rid = `rid-rounds-invisible-${identity ?? "anonymous"}`;
      await expectRouteError(
        await roundsRequest(identity, scenario.slug, scenario.mrAuthor, rid),
        404,
        ERROR_CODES.not_found,
        rid,
      );
    }
    const crossRid = "rid-rounds-cross-project";
    await expectRouteError(
      await roundsRequest("owner", scenario.slug, archived.mrAuthor, crossRid),
      404,
      ERROR_CODES.not_found,
      crossRid,
    );
    const archRid = "rid-rounds-archived";
    await expectRouteError(
      await roundsRequest("owner", archived.slug, archived.mrAuthor, archRid, archived),
      410,
      ERROR_CODES.project_archived,
      archRid,
    );
  });

  it("B5 单轮 MR 返回单元素 rounds、无分支提交时段落为空，重复读取快照稳定", async () => {
    const rid = "rid-rounds-single";
    const body = await readJsonRecord(
      await roundsRequest("reviewer", scenario.slug, scenario.mrOther, rid),
    );
    const rounds = body["rounds"] as Array<Record<string, unknown>>;
    expect(rounds).toHaveLength(1);
    expect(rounds[0]?.["round_number"]).toBe(1);
    expect(rounds[0]?.["voided"]).toBe(false);
    expect(rounds[0]?.["paragraphs"]).toEqual([]);

    const first = await readJsonRecord(
      await roundsRequest("owner", scenario.slug, scenario.mrAuthor, "rid-rounds-stable-1"),
    );
    const second = await readJsonRecord(
      await roundsRequest("owner", scenario.slug, scenario.mrAuthor, "rid-rounds-stable-2"),
    );
    expect(second).toEqual(first);
    const rows = await database()
      .db.select({ sourceId: paragraphVersions.sourceId })
      .from(paragraphVersions)
      .where(eq(paragraphVersions.projectId, scenario.projectId));
    expect(new Set(rows.map((row) => row.sourceId)).size).toBe(2);
  });
});
