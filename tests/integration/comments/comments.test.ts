/**
 * 评论发表、自动建讨论串、越权与分页（01 §8、02 §10、02 §11、04 §2.3）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import type { DatabaseHandle } from "@db/client";
import { threads } from "@db/schema";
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
  STATUS_PENDING,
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
const LIST_KEYS = ["items", "next_cursor", "snapshot_token", "total"];

function commentsPath(slug: string, mrId: string, query = ""): string {
  return `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}/comments${query}`;
}

suite("评论发表与分页（真实库）", () => {
  const prefix = createServicePrefix("comments-flow");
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

  function callGet(
    mrId: string,
    requestId: string,
    cookie?: string,
    query = "",
  ): Promise<Response> {
    return getComments(getRequest(commentsPath(scenario.slug, mrId, query), requestId, cookie), {
      params: Promise.resolve({ slug: scenario.slug, mrId }),
    });
  }

  function callPost(
    mrId: string,
    requestId: string,
    identity: IdentityAuth | undefined,
    body?: unknown,
  ): Promise<Response> {
    const request = jsonRequest({
      method: "POST",
      path: commentsPath(scenario.slug, mrId),
      requestId,
      cookie: identity?.cookie,
      csrfToken: identity?.csrfToken,
      ...(body === undefined ? {} : { body }),
    });
    return postComment(request, { params: Promise.resolve({ slug: scenario.slug, mrId }) });
  }

  async function threadsOf(mrId: string): Promise<Array<Record<string, unknown>>> {
    return database()
      .db.select({
        id: threads.id,
        mrId: threads.mrId,
        paragraphId: threads.paragraphId,
        status: threads.status,
      })
      .from(threads)
      .where(eq(threads.mrId, mrId));
  }

  it("行内评论自动建 open 讨论串，回复复用该串，MR 级评论不挂段落与讨论串", async () => {
    const mrId = await seedExtraMr(database().db, scenario, {
      id: newExtraMrId(prefix, "thread-flow"),
    });
    const inlineRid = "rid-inline-create";
    const inlineResponse = await callPost(mrId, inlineRid, auth("author"), {
      body: "行内意见",
      paragraph_id: scenario.paragraphOneId,
    });
    expect(inlineResponse.status).toBe(200);
    expectOkHeaders(inlineResponse, inlineRid);
    const inline = await readJsonRecord(inlineResponse);
    expect(sortedKeys(inline)).toEqual(COMMENT_ITEM_KEYS);
    expect(inline["author_id"]).toBe(scenario.authorId);
    expect(inline["body"]).toBe("行内意见");
    expect(inline["paragraph_id"]).toBe(scenario.paragraphOneId);
    expect(inline["thread_status"]).toBe("open");
    expect(inline["round_number"]).toBe(1);
    expect(inline["voided"]).toBe(false);
    const threadId = inline["thread_id"];
    expect(typeof threadId).toBe("string");
    const createdThreads = await threadsOf(mrId);
    expect(createdThreads).toHaveLength(1);
    expect(createdThreads[0]?.["id"]).toBe(threadId);
    expect(createdThreads[0]?.["paragraphId"]).toBe(scenario.paragraphOneId);
    expect(createdThreads[0]?.["status"]).toBe("open");

    const replyRid = "rid-inline-reply";
    const replyResponse = await callPost(mrId, replyRid, auth("reviewer"), {
      body: "回复意见",
      paragraph_id: scenario.paragraphOneId,
      thread_id: threadId,
    });
    expect(replyResponse.status).toBe(200);
    const reply = await readJsonRecord(replyResponse);
    expect(reply["thread_id"]).toBe(threadId);
    expect(reply["thread_status"]).toBe("open");
    expect(reply["paragraph_id"]).toBe(scenario.paragraphOneId);
    expect(await threadsOf(mrId)).toHaveLength(1);

    const mrLevelRid = "rid-mr-level";
    const mrLevelResponse = await callPost(mrId, mrLevelRid, auth("owner"), {
      body: "整体意见",
      paragraph_id: null,
      thread_id: null,
    });
    expect(mrLevelResponse.status).toBe(200);
    const mrLevel = await readJsonRecord(mrLevelResponse);
    expect(mrLevel["paragraph_id"]).toBeNull();
    expect(mrLevel["thread_id"]).toBeNull();
    expect(mrLevel["thread_status"]).toBeNull();

    const omittedRid = "rid-mr-level-omitted";
    const omittedResponse = await callPost(mrId, omittedRid, auth("author"), { body: "省略字段" });
    expect(omittedResponse.status).toBe(200);
    const omitted = await readJsonRecord(omittedResponse);
    expect(omitted["paragraph_id"]).toBeNull();
    expect(omitted["thread_id"]).toBeNull();
    expect(omitted["thread_status"]).toBeNull();

    const listRid = "rid-list-after-flow";
    const listResponse = await callGet(mrId, listRid, auth("owner").cookie);
    expect(listResponse.status).toBe(200);
    const list = await readJsonRecord(listResponse);
    expect(sortedKeys(list)).toEqual(LIST_KEYS);
    expect(list["total"]).toBe(4);
    const items = list["items"] as Array<Record<string, unknown>>;
    expect(items).toHaveLength(4);
    for (const item of items) {
      expect(sortedKeys(item)).toEqual(COMMENT_ITEM_KEYS);
      if (item["thread_id"] === null) {
        expect(item["thread_status"]).toBeNull();
      } else {
        expect(item["thread_status"]).toBe("open");
      }
    }
  });

  it("可写身份成功发表评论：发起人、协作者、被指派审稿人、主编", async () => {
    const mrId = await seedExtraMr(database().db, scenario, {
      id: newExtraMrId(prefix, "writable"),
      withCollaborator: true,
    });
    const expectedAuthors: Readonly<Record<string, string>> = {
      author: scenario.authorId,
      reviewer: scenario.reviewerId,
      collaborator: scenario.collaboratorId,
      owner: scenario.ownerId,
    };
    for (const [label, userId] of Object.entries(expectedAuthors)) {
      const rid = `rid-write-${label}`;
      const response = await callPost(mrId, rid, auth(label), {
        body: `by ${label}`,
        paragraph_id: null,
        thread_id: null,
      });
      expect(response.status).toBe(200);
      const body = await readJsonRecord(response);
      expect(body["author_id"]).toBe(userId);
      expect(sortedKeys(body)).toEqual(COMMENT_ITEM_KEYS);
    }
  });

  it("未登录 401、缺 CSRF 403，不可见身份一律 404", async () => {
    const mrId = await seedExtraMr(database().db, scenario, {
      id: newExtraMrId(prefix, "authz"),
    });
    const body = { body: "越权尝试", paragraph_id: null, thread_id: null };
    const anonymousRid = "rid-auth-anonymous";
    const anonymous = await callPost(mrId, anonymousRid, undefined, body);
    await expectApiError(
      anonymous,
      ERROR_HTTP[ERROR_CODES.unauthenticated],
      ERROR_CODES.unauthenticated,
      anonymousRid,
    );
    const noCsrfRid = "rid-auth-no-csrf";
    const noCsrf = await postComment(
      jsonRequest({
        method: "POST",
        path: commentsPath(scenario.slug, mrId),
        requestId: noCsrfRid,
        cookie: auth("author").cookie,
        body,
      }),
      { params: Promise.resolve({ slug: scenario.slug, mrId }) },
    );
    await expectApiError(
      noCsrf,
      ERROR_HTTP[ERROR_CODES.forbidden],
      ERROR_CODES.forbidden,
      noCsrfRid,
    );
    const badCsrfRid = "rid-auth-bad-csrf";
    const badCsrf = await callPost(
      mrId,
      badCsrfRid,
      { cookie: auth("author").cookie, csrfToken: "wrong-token" },
      body,
    );
    await expectApiError(
      badCsrf,
      ERROR_HTTP[ERROR_CODES.forbidden],
      ERROR_CODES.forbidden,
      badCsrfRid,
    );
    for (const label of ["otherAuthor", "outsider", "removed"] as const) {
      const rid = `rid-auth-hidden-${label}`;
      const response = await callPost(mrId, rid, auth(label), body);
      await expectApiError(response, ERROR_HTTP[ERROR_CODES.not_found], ERROR_CODES.not_found, rid);
    }
    const pendingMr = await seedExtraMr(database().db, scenario, {
      id: newExtraMrId(prefix, "pending-unassigned"),
      assigneeId: null,
      status: STATUS_PENDING,
    });
    const unassignedRid = "rid-auth-unassigned-reviewer";
    const unassigned = await callPost(pendingMr, unassignedRid, auth("reviewer"), body);
    await expectApiError(
      unassigned,
      ERROR_HTTP[ERROR_CODES.not_found],
      ERROR_CODES.not_found,
      unassignedRid,
    );
  });

  it("请求体非法一律 400 invalid_request：空正文、超长、未知字段、非法引用、缺 body", async () => {
    const mrId = await seedExtraMr(database().db, scenario, {
      id: newExtraMrId(prefix, "invalid-body"),
    });
    const cases: Array<{ readonly name: string; readonly body: unknown | undefined }> = [
      { name: "empty", body: { body: "" } },
      { name: "blank", body: { body: "   \n\t" } },
      { name: "long", body: { body: "a".repeat(4001) } },
      { name: "round-number", body: { body: "ok", round_number: 1 } },
      {
        name: "thread-mismatch",
        body: {
          body: "ok",
          paragraph_id: scenario.paragraphTwoId,
          thread_id: scenario.baseThreadId,
        },
      },
      { name: "paragraph-missing", body: { body: "ok", paragraph_id: "missing-paragraph" } },
      { name: "thread-without-paragraph", body: { body: "ok", thread_id: scenario.baseThreadId } },
      { name: "no-body", body: undefined },
    ];
    for (const item of cases) {
      const rid = `rid-invalid-${item.name}`;
      const response = await callPost(mrId, rid, auth("author"), item.body);
      await expectApiError(
        response,
        ERROR_HTTP[ERROR_CODES.invalid_request],
        ERROR_CODES.invalid_request,
        rid,
      );
    }
  });
});
