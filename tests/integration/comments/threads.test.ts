/**
 * 讨论串状态切换（02 §2、04 §2.3、05 §5.2）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import type { DatabaseHandle } from "@db/client";
import { threads } from "@db/schema";
import { ERROR_HTTP } from "@contracts/enums";
import { ERROR_CODES } from "@server/http";
import { closeServiceDatabase } from "@server/services";

import { PATCH as patchThread } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/threads/[threadId]/route";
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

const THREAD_RESULT_KEYS = ["mr_id", "paragraph_id", "project_id", "status", "thread_id"];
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

function commentsPath(slug: string, mrId: string): string {
  return `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}/comments`;
}

function threadPath(slug: string, mrId: string, threadId: string): string {
  return `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}/threads/${encodeURIComponent(threadId)}`;
}

suite("讨论串状态切换（真实库）", () => {
  const prefix = createServicePrefix("comments-threads");
  let handle: DatabaseHandle | undefined;
  let scenario: CommentsScenario;
  const auths = new Map<string, IdentityAuth>();

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  function auth(label: string): IdentityAuth {
    const found = auths.get(label);
    if (found === undefined) {
      throw new Error(`未装配身份：${label}`);
    }
    return found;
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    scenario = await seedCommentsScenario(database().db, prefix);
    const context = installCommentsRuntime(database().db);
    for (const [label, userId] of [
      ["owner", scenario.ownerId],
      ["author", scenario.authorId],
      ["reviewer", scenario.reviewerId],
      ["collaborator", scenario.collaboratorId],
      ["otherAuthor", scenario.otherAuthorId],
      ["outsider", scenario.outsiderId],
      ["removed", scenario.removedId],
    ] as const) {
      auths.set(label, await authFor(context, userId));
    }
  }, 60_000);

  afterAll(async () => {
    setAuthRuntime(null);
    if (handle !== undefined) {
      await cleanupCommentsPrefix(handle.db, prefix);
      await handle.pool.end();
    }
    await closeServiceDatabase();
  }, 60_000);

  async function createInlineThread(mrId: string): Promise<string> {
    const request = jsonRequest({
      method: "POST",
      path: commentsPath(scenario.slug, mrId),
      requestId: "rid-thread-seed-comment",
      cookie: auth("author").cookie,
      csrfToken: auth("author").csrfToken,
      body: { body: "锚点评论", paragraph_id: scenario.paragraphOneId },
    });
    const response = await postComment(request, {
      params: Promise.resolve({ slug: scenario.slug, mrId }),
    });
    if (response.status !== 200) {
      throw new Error(`创建讨论串前置评论失败：${response.status}`);
    }
    const body = await readJsonRecord(response);
    const threadId = body["thread_id"];
    if (typeof threadId !== "string") {
      throw new Error("响应缺少 thread_id");
    }
    return threadId;
  }

  function callPatch(
    mrId: string,
    threadId: string,
    requestId: string,
    identity: IdentityAuth | undefined,
    body?: unknown,
  ): Promise<Response> {
    const request = jsonRequest({
      method: "PATCH",
      path: threadPath(scenario.slug, mrId, threadId),
      requestId,
      cookie: identity?.cookie,
      csrfToken: identity?.csrfToken,
      ...(body === undefined ? {} : { body }),
    });
    return patchThread(request, {
      params: Promise.resolve({ slug: scenario.slug, mrId, threadId }),
    });
  }

  function callGet(mrId: string, requestId: string, cookie: string): Promise<Response> {
    return getComments(getRequest(commentsPath(scenario.slug, mrId), requestId, cookie), {
      params: Promise.resolve({ slug: scenario.slug, mrId }),
    });
  }

  async function dbThreadStatus(threadId: string): Promise<string | undefined> {
    const rows = await database()
      .db.select({ status: threads.status })
      .from(threads)
      .where(eq(threads.id, threadId));
    return rows[0]?.status;
  }

  it("发起人、主编、被指派审稿人都可切换 open/resolved，响应键集固定", async () => {
    const mrId = await seedExtraMr(database().db, scenario, {
      id: newExtraMrId(prefix, "thread-ok"),
    });
    const threadId = await createInlineThread(mrId);
    const resolvedRid = "rid-thread-resolved";
    const resolvedResponse = await callPatch(mrId, threadId, resolvedRid, auth("author"), {
      status: "resolved",
    });
    expect(resolvedResponse.status).toBe(200);
    expectOkHeaders(resolvedResponse, resolvedRid);
    const resolved = await readJsonRecord(resolvedResponse);
    expect(sortedKeys(resolved)).toEqual(THREAD_RESULT_KEYS);
    expect(resolved["project_id"]).toBe(scenario.projectId);
    expect(resolved["mr_id"]).toBe(mrId);
    expect(resolved["thread_id"]).toBe(threadId);
    expect(resolved["paragraph_id"]).toBe(scenario.paragraphOneId);
    expect(resolved["status"]).toBe("resolved");
    expect(await dbThreadStatus(threadId)).toBe("resolved");

    const reopenedRid = "rid-thread-reopened";
    const reopenedResponse = await callPatch(mrId, threadId, reopenedRid, auth("owner"), {
      status: "open",
    });
    expect(reopenedResponse.status).toBe(200);
    const reopened = await readJsonRecord(reopenedResponse);
    expect(reopened["status"]).toBe("open");
    expect(await dbThreadStatus(threadId)).toBe("open");

    const reviewerRid = "rid-thread-reviewer";
    const reviewerResponse = await callPatch(mrId, threadId, reviewerRid, auth("reviewer"), {
      status: "resolved",
    });
    expect(reviewerResponse.status).toBe(200);
    const reviewerBody = await readJsonRecord(reviewerResponse);
    expect(reviewerBody["status"]).toBe("resolved");
  });

  it("越权：协作者切换讨论串 403，不可见身份 404，未登录 401，缺 CSRF 403", async () => {
    const mrId = await seedExtraMr(database().db, scenario, {
      id: newExtraMrId(prefix, "thread-authz"),
      withCollaborator: true,
    });
    const threadId = await createInlineThread(mrId);
    const body = { status: "resolved" };
    const collaboratorRid = "rid-thread-collaborator";
    const collaboratorResponse = await callPatch(
      mrId,
      threadId,
      collaboratorRid,
      auth("collaborator"),
      body,
    );
    await expectApiError(
      collaboratorResponse,
      ERROR_HTTP[ERROR_CODES.forbidden],
      ERROR_CODES.forbidden,
      collaboratorRid,
    );
    for (const label of ["otherAuthor", "outsider", "removed"] as const) {
      const rid = `rid-thread-hidden-${label}`;
      const response = await callPatch(mrId, threadId, rid, auth(label), body);
      await expectApiError(response, ERROR_HTTP[ERROR_CODES.not_found], ERROR_CODES.not_found, rid);
    }
    const anonymousRid = "rid-thread-anonymous";
    const anonymous = await callPatch(mrId, threadId, anonymousRid, undefined, body);
    await expectApiError(
      anonymous,
      ERROR_HTTP[ERROR_CODES.unauthenticated],
      ERROR_CODES.unauthenticated,
      anonymousRid,
    );
    const noCsrfRid = "rid-thread-no-csrf";
    const noCsrf = await patchThread(
      jsonRequest({
        method: "PATCH",
        path: threadPath(scenario.slug, mrId, threadId),
        requestId: noCsrfRid,
        cookie: auth("author").cookie,
        body,
      }),
      { params: Promise.resolve({ slug: scenario.slug, mrId, threadId }) },
    );
    await expectApiError(
      noCsrf,
      ERROR_HTTP[ERROR_CODES.forbidden],
      ERROR_CODES.forbidden,
      noCsrfRid,
    );

    const pendingThreadId = `${prefix}-thread-pending`;
    await database().db.insert(threads).values({
      id: pendingThreadId,
      mrId: scenario.mrPending,
      paragraphId: scenario.paragraphOneId,
      status: "open",
    });
    const unassignedRid = "rid-thread-unassigned-reviewer";
    const unassigned = await callPatch(
      scenario.mrPending,
      pendingThreadId,
      unassignedRid,
      auth("reviewer"),
      body,
    );
    await expectApiError(
      unassigned,
      ERROR_HTTP[ERROR_CODES.not_found],
      ERROR_CODES.not_found,
      unassignedRid,
    );
    const mrAuthorRid = "rid-thread-mr-author";
    const mrAuthor = await callPatch(
      scenario.mrPending,
      pendingThreadId,
      mrAuthorRid,
      auth("author"),
      body,
    );
    expect(mrAuthor.status).toBe(200);
    expect((await readJsonRecord(mrAuthor))["status"]).toBe("resolved");
  });

  it("评论列表投影 thread_status：初始 open，切换 resolved 后重新 GET 得 resolved，MR 级评论为 null", async () => {
    const mrId = await seedExtraMr(database().db, scenario, {
      id: newExtraMrId(prefix, "thread-list-status"),
    });
    const threadId = await createInlineThread(mrId);
    const mrLevelRequest = jsonRequest({
      method: "POST",
      path: commentsPath(scenario.slug, mrId),
      requestId: "rid-thread-list-mr-level",
      cookie: auth("author").cookie,
      csrfToken: auth("author").csrfToken,
      body: { body: "整体意见", paragraph_id: null, thread_id: null },
    });
    const mrLevelResponse = await postComment(mrLevelRequest, {
      params: Promise.resolve({ slug: scenario.slug, mrId }),
    });
    expect(mrLevelResponse.status).toBe(200);
    expect((await readJsonRecord(mrLevelResponse))["thread_status"]).toBeNull();

    const initial = await callGet(mrId, "rid-thread-list-initial", auth("owner").cookie);
    expect(initial.status).toBe(200);
    const initialItems = (await readJsonRecord(initial))["items"] as Array<Record<string, unknown>>;
    expect(initialItems).toHaveLength(2);
    for (const item of initialItems) {
      expect(sortedKeys(item)).toEqual(COMMENT_ITEM_KEYS);
      if (item["thread_id"] === threadId) {
        expect(item["thread_status"]).toBe("open");
      } else {
        expect(item["thread_id"]).toBeNull();
        expect(item["thread_status"]).toBeNull();
      }
    }

    const resolvedRid = "rid-thread-list-resolved";
    const resolved = await callPatch(mrId, threadId, resolvedRid, auth("author"), {
      status: "resolved",
    });
    expect(resolved.status).toBe(200);

    const afterResolve = await callGet(mrId, "rid-thread-list-after-resolve", auth("owner").cookie);
    expect(afterResolve.status).toBe(200);
    const resolvedItems = (await readJsonRecord(afterResolve))["items"] as Array<
      Record<string, unknown>
    >;
    const threaded = resolvedItems.filter((item) => item["thread_id"] === threadId);
    expect(threaded).toHaveLength(1);
    expect(threaded[0]?.["thread_status"]).toBe("resolved");
    const mrLevel = resolvedItems.filter((item) => item["thread_id"] === null);
    expect(mrLevel).toHaveLength(1);
    expect(mrLevel[0]?.["thread_status"]).toBeNull();

    const reopenRid = "rid-thread-list-reopen";
    const reopen = await callPatch(mrId, threadId, reopenRid, auth("owner"), { status: "open" });
    expect(reopen.status).toBe(200);
    const afterReopen = await callGet(mrId, "rid-thread-list-after-reopen", auth("owner").cookie);
    expect(afterReopen.status).toBe(200);
    const reopenedItems = (await readJsonRecord(afterReopen))["items"] as Array<
      Record<string, unknown>
    >;
    expect(reopenedItems.find((item) => item["thread_id"] === threadId)?.["thread_status"]).toBe(
      "open",
    );
  });

  it("非法状态、未知字段、缺 body 400；不存在或跨 MR 的 threadId 404", async () => {
    const mrId = await seedExtraMr(database().db, scenario, {
      id: newExtraMrId(prefix, "thread-invalid"),
    });
    const threadId = await createInlineThread(mrId);
    const invalidBodies: Array<{ readonly name: string; readonly body: unknown | undefined }> = [
      { name: "closed", body: { status: "closed" } },
      { name: "empty", body: { status: "" } },
      { name: "missing", body: {} },
      { name: "unknown", body: { status: "open", extra: 1 } },
      { name: "no-body", body: undefined },
    ];
    for (const item of invalidBodies) {
      const rid = `rid-thread-invalid-${item.name}`;
      const response = await callPatch(mrId, threadId, rid, auth("author"), item.body);
      await expectApiError(
        response,
        ERROR_HTTP[ERROR_CODES.invalid_request],
        ERROR_CODES.invalid_request,
        rid,
      );
    }
    const missingRid = "rid-thread-missing";
    const missing = await callPatch(mrId, "missing-thread-id", missingRid, auth("author"), {
      status: "open",
    });
    await expectApiError(
      missing,
      ERROR_HTTP[ERROR_CODES.not_found],
      ERROR_CODES.not_found,
      missingRid,
    );
    const crossMrRid = "rid-thread-cross-mr";
    const crossMr = await callPatch(scenario.mrInReview, threadId, crossMrRid, auth("author"), {
      status: "open",
    });
    await expectApiError(
      crossMr,
      ERROR_HTTP[ERROR_CODES.not_found],
      ERROR_CODES.not_found,
      crossMrRid,
    );
  });
});
