/**
 * 讨论串状态切换（02 §2、04 §2.3、05 §5.2）。
 */
import { afterAll, beforeAll, describe, it } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { ERROR_HTTP } from "@contracts/enums";
import { ERROR_CODES } from "@server/http";
import { closeServiceDatabase } from "@server/services";

import { PATCH as patchThread } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/threads/[threadId]/route";
import { POST as postComment } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/comments/route";
import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";

import { connectTestDatabase, probeDatabase, reportSkip } from "../support/database";
import {
  authFor,
  cleanupCommentsPrefix,
  createServicePrefix,
  expectApiError,
  installCommentsRuntime,
  jsonRequest,
  newExtraMrId,
  readJsonRecord,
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
