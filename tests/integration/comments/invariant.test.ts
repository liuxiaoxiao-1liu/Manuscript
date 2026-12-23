/**
 * 不变量 5：已解派审稿人与已移出协作者对该 MR 评论立即 404（01 §6）。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";

import type { DatabaseHandle } from "@db/client";
import { mergeRequestCollaborators, mergeRequests } from "@db/schema";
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
  STATUS_IN_REVIEW,
  authFor,
  cleanupCommentsPrefix,
  createServicePrefix,
  expectApiError,
  getRequest,
  installCommentsRuntime,
  jsonRequest,
  newExtraMrId,
  seedCommentsScenario,
  seedExtraMr,
  type CommentsScenario,
  type IdentityAuth,
} from "./support";

process.env.CURSOR_SECRET ??= "integration-cursor-secret-at-least-32-characters";
process.env.SESSION_SECRET ??= "integration-session-secret-at-least-32-charact";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

function commentsPath(slug: string, mrId: string): string {
  return `/api/projects/${encodeURIComponent(slug)}/merge-requests/${encodeURIComponent(mrId)}/comments`;
}

suite("评论可见性不变量 5（真实库）", () => {
  const prefix = createServicePrefix("comments-invariant");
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
      ["author", scenario.authorId],
      ["reviewer", scenario.reviewerId],
      ["collaborator", scenario.collaboratorId],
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

  function callGet(mrId: string, requestId: string, cookie: string): Promise<Response> {
    return getComments(getRequest(commentsPath(scenario.slug, mrId), requestId, cookie), {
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

  it("已解派审稿人立即 404，发起人仍可见", async () => {
    const db = database().db;
    const unassignedMr = newExtraMrId(prefix, "unassigned");
    await seedExtraMr(db, scenario, {
      id: unassignedMr,
      assigneeId: scenario.reviewerId,
      status: STATUS_IN_REVIEW,
    });
    const posted = await callPost(unassignedMr, "rid-inv-post", auth("author"), {
      body: "参与评论",
      paragraph_id: null,
      thread_id: null,
    });
    expect(posted.status).toBe(200);
    const beforeRid = "rid-inv-reviewer-before";
    const before = await callGet(unassignedMr, beforeRid, auth("reviewer").cookie);
    expect(before.status).toBe(200);
    await db
      .update(mergeRequests)
      .set({ assigneeId: null })
      .where(eq(mergeRequests.id, unassignedMr));
    const afterRid = "rid-inv-reviewer-after";
    const after = await callGet(unassignedMr, afterRid, auth("reviewer").cookie);
    await expectApiError(after, ERROR_HTTP[ERROR_CODES.not_found], ERROR_CODES.not_found, afterRid);
    const authorRid = "rid-inv-author-after";
    const authorView = await callGet(unassignedMr, authorRid, auth("author").cookie);
    expect(authorView.status).toBe(200);
  });

  it("已移出协作者立即 404，发起人仍可见", async () => {
    const db = database().db;
    const collabMr = newExtraMrId(prefix, "collab-removed");
    await seedExtraMr(db, scenario, { id: collabMr, withCollaborator: true });
    const collabPosted = await callPost(collabMr, "rid-collab-post", auth("author"), {
      body: "协作基线",
      paragraph_id: null,
      thread_id: null,
    });
    expect(collabPosted.status).toBe(200);
    const collabBeforeRid = "rid-collab-before";
    const collabBefore = await callGet(collabMr, collabBeforeRid, auth("collaborator").cookie);
    expect(collabBefore.status).toBe(200);
    await db
      .delete(mergeRequestCollaborators)
      .where(
        and(
          eq(mergeRequestCollaborators.mrId, collabMr),
          eq(mergeRequestCollaborators.userId, scenario.collaboratorId),
        ),
      );
    const collabAfterRid = "rid-collab-after";
    const collabAfter = await callGet(collabMr, collabAfterRid, auth("collaborator").cookie);
    await expectApiError(
      collabAfter,
      ERROR_HTTP[ERROR_CODES.not_found],
      ERROR_CODES.not_found,
      collabAfterRid,
    );
    const collabAuthorRid = "rid-collab-author";
    const collabAuthor = await callGet(collabMr, collabAuthorRid, auth("author").cookie);
    expect(collabAuthor.status).toBe(200);
  });
});
