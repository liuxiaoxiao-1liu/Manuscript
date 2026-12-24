import { afterEach, beforeEach, describe, it } from "vitest";

import { ERROR_CODES } from "@server/http";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { POST as createMrRoute } from "../../../app/api/projects/[slug]/merge-requests/route";
import { POST as assignMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/assign/route";
import { POST as rejectAssignmentRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/reject-assignment/route";
import { POST as requestChangesRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/request-changes/route";
import { POST as resubmitMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/resubmit/route";
import { POST as approveMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/approve/route";
import { POST as resolveConflictRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/resolve-conflict/route";
import { POST as mergeMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/merge/route";
import { POST as closeMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/close/route";
import { POST as withdrawMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/withdraw/route";
import { POST as unassignMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/unassign/route";
import { POST as returnMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/return/route";
import { POST as addCollaboratorRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/collaborators/route";
import { DELETE as removeCollaboratorRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/collaborators/[userId]/route";

import {
  ASSIGN_BODY,
  COLLABORATOR_BODY,
  CREATE_BODY,
  MERGE_BODY,
  expectError,
  installFakeSession,
  writeRequest,
  type SessionFixture,
} from "./mr-routes-harness";

describe("MR 写路由：路径与载荷校验返回 invalid_request", () => {
  let session: SessionFixture;

  beforeEach(() => {
    session = installFakeSession();
  });

  afterEach(() => setAuthRuntime(null));

  function requestFor(method: "POST" | "DELETE", path: string, body?: unknown): Request {
    return writeRequest({
      method,
      path,
      requestId: "rid-mr-invalid",
      cookie: session.cookie,
      csrfToken: session.csrfToken,
      ...(body === undefined ? {} : { body }),
    });
  }

  it("创建 MR：缺 branch_id、类型非法、未知字段均 400 invalid_request", async () => {
    for (const body of [
      {},
      { branch_id: "" },
      { branch_id: 7 },
      { branch_id: "br-1", status: "merged" },
    ]) {
      const response = await createMrRoute(
        requestFor("POST", "/api/projects/demo/merge-requests", body),
        { params: Promise.resolve({ slug: "demo" }) },
      );
      await expectError(response, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
    }
  });

  it("指派：缺 assignee_id 与未知字段均 400 invalid_request", async () => {
    for (const body of [{}, { assignee_id: "" }, { assignee_id: "u-2", role: "REVIEWER" }]) {
      const response = await assignMrRoute(
        requestFor("POST", "/api/projects/demo/merge-requests/mr-1/assign", body),
        { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) },
      );
      await expectError(response, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
    }
  });

  it("无 body 动作：多余字段与 null 均 400 invalid_request", async () => {
    for (const body of [{ close_reason: "owner_closed" }, null]) {
      const response = await closeMrRoute(
        requestFor("POST", "/api/projects/demo/merge-requests/mr-1/close", body),
        { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) },
      );
      await expectError(response, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
    }
  });

  it("合并：缺 token 返回 400 missing_revision，其余形状错误返回 invalid_request", async () => {
    const missingToken = await mergeMrRoute(
      requestFor("POST", "/api/projects/demo/merge-requests/mr-1/merge", {
        client_request_id: "req-1",
      }),
      { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) },
    );
    await expectError(missingToken, 400, ERROR_CODES.missing_revision, "rid-mr-invalid");

    const missingBody = await mergeMrRoute(
      requestFor("POST", "/api/projects/demo/merge-requests/mr-1/merge"),
      { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) },
    );
    await expectError(missingBody, 400, ERROR_CODES.missing_revision, "rid-mr-invalid");

    for (const body of [
      { expected_main_revision_token: "tok-1" },
      { expected_main_revision_token: "", client_request_id: "req-1" },
      { expected_main_revision_token: "tok-1", client_request_id: "req-1", extra: 1 },
      { expected_main_revision_token: 42, client_request_id: "req-1" },
    ]) {
      const response = await mergeMrRoute(
        requestFor("POST", "/api/projects/demo/merge-requests/mr-1/merge", body),
        { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) },
      );
      await expectError(response, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
    }
  });

  it("协作者增删：缺 user_id、未知字段、路径与 body 不一致均 400 invalid_request", async () => {
    for (const body of [{}, { user_id: "" }, { user_id: "u-2", extra: "spoof" }]) {
      const response = await addCollaboratorRoute(
        requestFor("POST", "/api/projects/demo/merge-requests/mr-1/collaborators", body),
        { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) },
      );
      await expectError(response, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
    }

    const mismatch = await removeCollaboratorRoute(
      requestFor("DELETE", "/api/projects/demo/merge-requests/mr-1/collaborators/user-2", {
        user_id: "user-9",
      }),
      { params: Promise.resolve({ slug: "demo", mrId: "mr-1", userId: "user-2" }) },
    );
    await expectError(mismatch, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
  });

  it("非法 slug、mrId、userId 与未知查询参数均 400 invalid_request", async () => {
    const badSlug = await createMrRoute(
      requestFor("POST", "/api/projects/bad%20slug/merge-requests", CREATE_BODY),
      { params: Promise.resolve({ slug: "bad slug" }) },
    );
    await expectError(badSlug, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");

    const longId = "x".repeat(129);
    const badIdParams = { slug: "demo", mrId: longId };
    const badPathPrefix = "/api/projects/demo/merge-requests/bad";
    const badMrIdRequests: Promise<Response>[] = [
      assignMrRoute(requestFor("POST", `${badPathPrefix}/assign`, ASSIGN_BODY), {
        params: Promise.resolve(badIdParams),
      }),
      rejectAssignmentRoute(requestFor("POST", `${badPathPrefix}/reject-assignment`), {
        params: Promise.resolve(badIdParams),
      }),
      requestChangesRoute(requestFor("POST", `${badPathPrefix}/request-changes`), {
        params: Promise.resolve(badIdParams),
      }),
      resubmitMrRoute(requestFor("POST", `${badPathPrefix}/resubmit`), {
        params: Promise.resolve(badIdParams),
      }),
      approveMrRoute(requestFor("POST", `${badPathPrefix}/approve`), {
        params: Promise.resolve(badIdParams),
      }),
      resolveConflictRoute(requestFor("POST", `${badPathPrefix}/resolve-conflict`), {
        params: Promise.resolve(badIdParams),
      }),
      mergeMrRoute(requestFor("POST", `${badPathPrefix}/merge`, MERGE_BODY), {
        params: Promise.resolve(badIdParams),
      }),
      closeMrRoute(requestFor("POST", `${badPathPrefix}/close`), {
        params: Promise.resolve(badIdParams),
      }),
      withdrawMrRoute(requestFor("POST", `${badPathPrefix}/withdraw`), {
        params: Promise.resolve(badIdParams),
      }),
      unassignMrRoute(requestFor("POST", `${badPathPrefix}/unassign`), {
        params: Promise.resolve(badIdParams),
      }),
      returnMrRoute(requestFor("POST", `${badPathPrefix}/return`), {
        params: Promise.resolve(badIdParams),
      }),
      addCollaboratorRoute(
        requestFor("POST", `${badPathPrefix}/collaborators`, COLLABORATOR_BODY),
        {
          params: Promise.resolve(badIdParams),
        },
      ),
      removeCollaboratorRoute(requestFor("DELETE", `${badPathPrefix}/collaborators/user-2`), {
        params: Promise.resolve({ ...badIdParams, userId: "user-2" }),
      }),
    ];
    for (const response of await Promise.all(badMrIdRequests)) {
      await expectError(response, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
    }

    const badUserId = await removeCollaboratorRoute(
      requestFor("DELETE", "/api/projects/demo/merge-requests/mr-1/collaborators/bad"),
      { params: Promise.resolve({ slug: "demo", mrId: "mr-1", userId: longId }) },
    );
    await expectError(badUserId, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");

    const badQuery = await approveMrRoute(
      requestFor("POST", "/api/projects/demo/merge-requests/mr-1/approve?force=1"),
      { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) },
    );
    await expectError(badQuery, 400, ERROR_CODES.invalid_request, "rid-mr-invalid");
  });
});
