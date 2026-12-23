/**
 * 评论可见性、查询形状、不变量 5 与归档口径（01 §5、01 §6 #5、01 §8、02 §11）。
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
import { PATCH as patchThread } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/threads/[threadId]/route";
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

const LIST_KEYS = ["items", "next_cursor", "snapshot_token", "total"];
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

const VISIBLE_LABELS = ["owner", "author", "reviewer", "collaborator"] as const;
const HIDDEN_LABELS = ["otherAuthor", "outsider", "removed"] as const;

function commentsPath(slug: string, mrId: string, query = ""): string {
  return `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}/comments${query}`;
}

function threadPath(slug: string, mrId: string, threadId: string): string {
  return `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}/threads/${encodeURIComponent(threadId)}`;
}

suite("评论可见性与边界（真实库）", () => {
  const prefix = createServicePrefix("comments-visibility");
  const archivedPrefix = createServicePrefix("comments-archived");
  let handle: DatabaseHandle | undefined;
  let scenario: CommentsScenario;
  let archived: CommentsScenario;
  const auths = new Map<string, IdentityAuth>();
  let archivedOwner: IdentityAuth;
  let archivedOutsider: IdentityAuth;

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
    archived = await seedCommentsScenario(database().db, archivedPrefix, { archived: true });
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
    archivedOwner = await authFor(context, archived.ownerId);
    archivedOutsider = await authFor(context, archived.outsiderId);
  }, 60_000);

  afterAll(async () => {
    setAuthRuntime(null);
    if (handle !== undefined) {
      await cleanupCommentsPrefix(handle.db, prefix);
      await cleanupCommentsPrefix(handle.db, archivedPrefix);
      await handle.pool.end();
    }
    await closeServiceDatabase();
  }, 60_000);

  function callGet(
    slug: string,
    mrId: string,
    requestId: string,
    cookie?: string,
    query = "",
  ): Promise<Response> {
    return getComments(getRequest(commentsPath(slug, mrId, query), requestId, cookie), {
      params: Promise.resolve({ slug, mrId }),
    });
  }

  function callPost(
    slug: string,
    mrId: string,
    requestId: string,
    identity: IdentityAuth | undefined,
    body?: unknown,
  ): Promise<Response> {
    const request = jsonRequest({
      method: "POST",
      path: commentsPath(slug, mrId),
      requestId,
      cookie: identity?.cookie,
      csrfToken: identity?.csrfToken,
      ...(body === undefined ? {} : { body }),
    });
    return postComment(request, { params: Promise.resolve({ slug, mrId }) });
  }

  function callPatch(
    slug: string,
    mrId: string,
    threadId: string,
    requestId: string,
    identity: IdentityAuth | undefined,
    body?: unknown,
  ): Promise<Response> {
    const request = jsonRequest({
      method: "PATCH",
      path: threadPath(slug, mrId, threadId),
      requestId,
      cookie: identity?.cookie,
      csrfToken: identity?.csrfToken,
      ...(body === undefined ? {} : { body }),
    });
    return patchThread(request, { params: Promise.resolve({ slug, mrId, threadId }) });
  }

  it("六类身份可见性：主编/发起人/协作者/被指派审稿人 200，其余一律 404", async () => {
    for (const label of VISIBLE_LABELS) {
      const rid = `rid-vis-on-${label}`;
      const response = await callGet(scenario.slug, scenario.mrInReview, rid, auth(label).cookie);
      expect(response.status).toBe(200);
      expectOkHeaders(response, rid);
      const body = await readJsonRecord(response);
      expect(sortedKeys(body)).toEqual(LIST_KEYS);
      expect(body["total"]).toBe(1);
      const items = body["items"] as Array<Record<string, unknown>>;
      expect(items).toHaveLength(1);
      const item = items[0] as Record<string, unknown>;
      expect(sortedKeys(item)).toEqual(COMMENT_ITEM_KEYS);
      expect(item["comment_id"]).toBe(scenario.inReviewCommentId);
      expect(item["author_id"]).toBe(scenario.authorId);
      expect(item["paragraph_id"]).toBeNull();
      expect(item["thread_id"]).toBeNull();
      expect(item["thread_status"]).toBeNull();
      expect(item["round_number"]).toBe(1);
      expect(item["voided"]).toBe(false);
      expect(typeof item["created_at"]).toBe("string");
    }
    for (const label of HIDDEN_LABELS) {
      const rid = `rid-vis-off-${label}`;
      const response = await callGet(scenario.slug, scenario.mrInReview, rid, auth(label).cookie);
      await expectApiError(response, ERROR_HTTP[ERROR_CODES.not_found], ERROR_CODES.not_found, rid);
    }
    const anonymousRid = "rid-vis-anonymous";
    const anonymous = await callGet(scenario.slug, scenario.mrInReview, anonymousRid);
    await expectApiError(
      anonymous,
      ERROR_HTTP[ERROR_CODES.not_found],
      ERROR_CODES.not_found,
      anonymousRid,
    );
  });

  it("查询形状非法 400；项目或 MR 不存在、跨项目 ID 一律 404", async () => {
    const authorCookie = auth("author").cookie;
    for (const [index, query] of ["?scope=bogus", "?foo=1", "?scope=latest&scope=all"].entries()) {
      const rid = `rid-query-shape-${index}`;
      const response = await callGet(scenario.slug, scenario.mrInReview, rid, authorCookie, query);
      await expectApiError(
        response,
        ERROR_HTTP[ERROR_CODES.invalid_request],
        ERROR_CODES.invalid_request,
        rid,
      );
    }
    const missingProjectRid = "rid-missing-project";
    const missingProject = await callGet(
      `${prefix}-missing`,
      scenario.mrInReview,
      missingProjectRid,
      authorCookie,
    );
    await expectApiError(
      missingProject,
      ERROR_HTTP[ERROR_CODES.not_found],
      ERROR_CODES.not_found,
      missingProjectRid,
    );
    const missingMrRid = "rid-missing-mr";
    const missingMr = await callGet(
      scenario.slug,
      `${prefix}-missing-mr`,
      missingMrRid,
      authorCookie,
    );
    await expectApiError(
      missingMr,
      ERROR_HTTP[ERROR_CODES.not_found],
      ERROR_CODES.not_found,
      missingMrRid,
    );
    const crossProjectRid = "rid-cross-project";
    const crossProject = await callGet(
      scenario.slug,
      archived.mrInReview,
      crossProjectRid,
      authorCookie,
    );
    await expectApiError(
      crossProject,
      ERROR_HTTP[ERROR_CODES.not_found],
      ERROR_CODES.not_found,
      crossProjectRid,
    );
  });

  it("归档项目：可见身份读写 410 project_archived，不可见身份仍 404", async () => {
    const getRid = "rid-archived-get";
    const getResponse = await callGet(
      archived.slug,
      archived.mrInReview,
      getRid,
      archivedOwner.cookie,
    );
    await expectApiError(
      getResponse,
      ERROR_HTTP[ERROR_CODES.project_archived],
      ERROR_CODES.project_archived,
      getRid,
    );
    const postRid = "rid-archived-post";
    const postResponse = await callPost(
      archived.slug,
      archived.mrInReview,
      postRid,
      archivedOwner,
      {
        body: "归档后评论",
        paragraph_id: null,
        thread_id: null,
      },
    );
    await expectApiError(
      postResponse,
      ERROR_HTTP[ERROR_CODES.project_archived],
      ERROR_CODES.project_archived,
      postRid,
    );
    const patchRid = "rid-archived-patch";
    const patchResponse = await callPatch(
      archived.slug,
      archived.mrInReview,
      archived.baseThreadId,
      patchRid,
      archivedOwner,
      { status: "resolved" },
    );
    await expectApiError(
      patchResponse,
      ERROR_HTTP[ERROR_CODES.project_archived],
      ERROR_CODES.project_archived,
      patchRid,
    );
    const outsiderRid = "rid-archived-outsider";
    const outsider = await callGet(
      archived.slug,
      archived.mrInReview,
      outsiderRid,
      archivedOutsider.cookie,
    );
    await expectApiError(
      outsider,
      ERROR_HTTP[ERROR_CODES.not_found],
      ERROR_CODES.not_found,
      outsiderRid,
    );
  });
});
