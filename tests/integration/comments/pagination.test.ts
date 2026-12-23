/**
 * 评论列表分页：游标与 snapshot_token（02 §10、03 §5）。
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
  newExtraMrId,
  readJsonRecord,
  seedCommentsScenario,
  seedExtraMr,
  sortedKeys,
  type CommentsScenario,
  type IdentityAuth,
} from "./support";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const LIST_KEYS = ["items", "next_cursor", "snapshot_token", "total"];

function commentsPath(slug: string, mrId: string, query = ""): string {
  return `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}/comments${query}`;
}

suite("评论列表分页（真实库）", () => {
  const prefix = createServicePrefix("comments-pagination");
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

  function callPost(mrId: string, requestId: string, body: unknown): Promise<Response> {
    const request = jsonRequest({
      method: "POST",
      path: commentsPath(scenario.slug, mrId),
      requestId,
      cookie: author.cookie,
      csrfToken: author.csrfToken,
      body,
    });
    return postComment(request, { params: Promise.resolve({ slug: scenario.slug, mrId }) });
  }

  it("游标与 snapshot_token 翻页并集等于全集，total 同源", async () => {
    const mrId = await seedExtraMr(database().db, scenario, {
      id: newExtraMrId(prefix, "pagination"),
    });
    for (const [index, body] of ["第一条", "第二条"].entries()) {
      const response = await callPost(mrId, `rid-page-post-${index}`, { body });
      expect(response.status).toBe(200);
    }
    const firstRid = "rid-page-first";
    const firstResponse = await callGet(mrId, firstRid, owner.cookie, "?page_size=1");
    expect(firstResponse.status).toBe(200);
    expectOkHeaders(firstResponse, firstRid);
    const first = await readJsonRecord(firstResponse);
    expect(sortedKeys(first)).toEqual(LIST_KEYS);
    expect(first["total"]).toBe(2);
    const firstItems = first["items"] as Array<Record<string, unknown>>;
    expect(firstItems).toHaveLength(1);
    const cursor = first["next_cursor"];
    const snapshotToken = first["snapshot_token"];
    expect(typeof cursor).toBe("string");
    expect(typeof snapshotToken).toBe("string");

    const secondRid = "rid-page-second";
    const secondResponse = await callGet(
      mrId,
      secondRid,
      owner.cookie,
      `?page_size=1&cursor=${encodeURIComponent(String(cursor))}&snapshot_token=${encodeURIComponent(String(snapshotToken))}`,
    );
    expect(secondResponse.status).toBe(200);
    const second = await readJsonRecord(secondResponse);
    expect(second["total"]).toBe(2);
    expect(second["next_cursor"]).toBeNull();
    expect(second["snapshot_token"]).toBe(snapshotToken);
    const secondItems = second["items"] as Array<Record<string, unknown>>;
    expect(secondItems).toHaveLength(1);
    const ids = new Set([
      String(firstItems[0]?.["comment_id"]),
      String(secondItems[0]?.["comment_id"]),
    ]);
    expect(ids.size).toBe(2);

    const cursorOnlyRid = "rid-page-cursor-only";
    const cursorOnly = await callGet(
      mrId,
      cursorOnlyRid,
      owner.cookie,
      `?cursor=${encodeURIComponent(String(cursor))}`,
    );
    await expectApiError(
      cursorOnly,
      ERROR_HTTP[ERROR_CODES.invalid_cursor],
      ERROR_CODES.invalid_cursor,
      cursorOnlyRid,
    );
    const tooBigRid = "rid-page-too-big";
    const tooBig = await callGet(mrId, tooBigRid, owner.cookie, "?page_size=101");
    await expectApiError(
      tooBig,
      ERROR_HTTP[ERROR_CODES.page_size_exceeded],
      ERROR_CODES.page_size_exceeded,
      tooBigRid,
    );
  });
});
