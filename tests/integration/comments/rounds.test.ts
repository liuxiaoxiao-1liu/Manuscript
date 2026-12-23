/**
 * 轮次绑定与只读历史（02 §2、03 §8）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { ERROR_HTTP } from "@contracts/enums";
import { ERROR_CODES } from "@server/http";
import { closeServiceDatabase } from "@server/services";

import {
  GET as getComments,
  POST as postComment,
} from "../../../app/api/projects/[slug]/merge-requests/[mrId]/comments/route";
import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  authFor,
  cleanupCommentsPrefix,
  createServicePrefix,
  expectApiError,
  expectOkHeaders,
  getRequest,
  installCommentsRuntime,
  jsonRequest,
  readJsonRecord,
  seedCommentsScenario,
  sortedKeys,
  type CommentsScenario,
  type IdentityAuth,
} from "./support";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const COMMENT_ITEM_KEYS = [
  "author_id",
  "body",
  "comment_id",
  "created_at",
  "paragraph_id",
  "round_number",
  "thread_id",
  "thread_status",
  "voided",
];

function commentsPath(slug: string, mrId: string, query = ""): string {
  return `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}/comments${query}`;
}

suite("轮次投影与历史只读（真实库）", () => {
  const prefix = createServicePrefix("comments-rounds");
  let handle: DatabaseHandle | undefined;
  let scenario: CommentsScenario;
  let owner: IdentityAuth;
  let author: IdentityAuth;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    scenario = await seedCommentsScenario(database().db, prefix);
    const context = installCommentsRuntime(database().db);
    owner = await authFor(context, scenario.ownerId);
    author = await authFor(context, scenario.authorId);
  }, 60_000);

  afterAll(async () => {
    setAuthRuntime(null);
    if (handle !== undefined) {
      await cleanupCommentsPrefix(handle.db, prefix);
      await handle.pool.end();
    }
    await closeServiceDatabase();
  }, 60_000);

  function callGet(mrId: string, requestId: string, cookie: string, query = ""): Promise<Response> {
    return getComments(getRequest(commentsPath(scenario.slug, mrId, query), requestId, cookie), {
      params: Promise.resolve({ slug: scenario.slug, mrId }),
    });
  }

  function callPost(
    mrId: string,
    requestId: string,
    identity: IdentityAuth,
    body: unknown,
  ): Promise<Response> {
    const request = jsonRequest({
      method: "POST",
      path: commentsPath(scenario.slug, mrId),
      requestId,
      cookie: identity.cookie,
      csrfToken: identity.csrfToken,
      body,
    });
    return postComment(request, { params: Promise.resolve({ slug: scenario.slug, mrId }) });
  }

  it("scope 缺省与 latest 只返回当前轮次；scope=all 返回历史并带 voided", async () => {
    const latestRid = "rid-rounds-latest-default";
    const latestResponse = await callGet(scenario.mrRounds, latestRid, owner.cookie);
    expect(latestResponse.status).toBe(200);
    expectOkHeaders(latestResponse, latestRid);
    const latest = await readJsonRecord(latestResponse);
    expect(sortedKeys(latest)).toEqual(["items", "next_cursor", "snapshot_token", "total"]);
    expect(latest["total"]).toBe(1);
    const latestItems = latest["items"] as Array<Record<string, unknown>>;
    expect(latestItems).toHaveLength(1);
    expect(sortedKeys(latestItems[0] as Record<string, unknown>)).toEqual(COMMENT_ITEM_KEYS);
    expect(latestItems[0]?.["comment_id"]).toBe(scenario.roundsRoundTwoCommentId);
    expect(latestItems[0]?.["round_number"]).toBe(2);
    expect(latestItems[0]?.["voided"]).toBe(false);

    const explicitRid = "rid-rounds-latest-explicit";
    const explicitResponse = await callGet(
      scenario.mrRounds,
      explicitRid,
      owner.cookie,
      "?scope=latest",
    );
    expect(explicitResponse.status).toBe(200);
    const explicit = await readJsonRecord(explicitResponse);
    expect(explicit["total"]).toBe(1);

    const allRid = "rid-rounds-all";
    const allResponse = await callGet(scenario.mrRounds, allRid, owner.cookie, "?scope=all");
    expect(allResponse.status).toBe(200);
    const all = await readJsonRecord(allResponse);
    expect(all["total"]).toBe(2);
    const allItems = all["items"] as Array<Record<string, unknown>>;
    expect(allItems.map((item) => item["round_number"])).toEqual([1, 2]);
    expect(allItems.map((item) => item["voided"])).toEqual([true, false]);
    expect(allItems.map((item) => item["comment_id"])).toEqual([
      scenario.roundsRoundOneCommentId,
      scenario.roundsRoundTwoCommentId,
    ]);
    for (const item of allItems) {
      expect(sortedKeys(item)).toEqual(COMMENT_ITEM_KEYS);
      expect(item).not.toHaveProperty("voided_by_event");
      expect(item).not.toHaveProperty("base_revision_internal");
      expect(item).not.toHaveProperty("head_revision_internal");
    }
  });

  it("写入落在当前轮次；不得自带轮次写历史；历史评论读取为 voided", async () => {
    const writeRid = "rid-history-write";
    const writeResponse = await callPost(scenario.mrHistory, writeRid, author, {
      body: "当前轮次评论",
    });
    expect(writeResponse.status).toBe(200);
    const written = await readJsonRecord(writeResponse);
    expect(sortedKeys(written)).toEqual(COMMENT_ITEM_KEYS);
    expect(written["round_number"]).toBe(2);
    expect(written["voided"]).toBe(false);
    const newCommentId = String(written["comment_id"]);

    const pastRid = "rid-history-write-past";
    const pastResponse = await callPost(scenario.mrHistory, pastRid, author, {
      body: "试图写历史轮次",
      round_number: 1,
    });
    await expectApiError(
      pastResponse,
      ERROR_HTTP[ERROR_CODES.invalid_request],
      ERROR_CODES.invalid_request,
      pastRid,
    );

    const latestRid = "rid-history-latest";
    const latestResponse = await callGet(scenario.mrHistory, latestRid, owner.cookie);
    expect(latestResponse.status).toBe(200);
    const latest = await readJsonRecord(latestResponse);
    expect(latest["total"]).toBe(1);
    const latestItems = latest["items"] as Array<Record<string, unknown>>;
    expect(latestItems.map((item) => item["comment_id"])).toEqual([newCommentId]);
    expect(latestItems[0]?.["round_number"]).toBe(2);

    const allRid = "rid-history-all";
    const allResponse = await callGet(scenario.mrHistory, allRid, owner.cookie, "?scope=all");
    expect(allResponse.status).toBe(200);
    const all = await readJsonRecord(allResponse);
    expect(all["total"]).toBe(2);
    const allItems = all["items"] as Array<Record<string, unknown>>;
    expect(allItems.map((item) => item["round_number"])).toEqual([1, 2]);
    expect(allItems.map((item) => item["voided"])).toEqual([true, false]);
    expect(allItems[0]?.["comment_id"]).toBe(scenario.historyRoundOneCommentId);
    expect(allItems[1]?.["comment_id"]).toBe(newCommentId);
  });
});
