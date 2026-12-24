import { expect } from "vitest";

import { createAuthContext, createCsrfToken, SESSION_COOKIE_NAME } from "@server/auth";
import type { Database } from "@server/repositories";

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
import { silentLogger } from "../../support/silent-logger";

const FUTURE = new Date("2099-01-01T00:00:00.000Z");
const SESSION_TOKEN = "unit-mr-route-session-token";

export interface SessionFixture {
  readonly cookie: string;
  readonly csrfToken: string;
}

export function installFakeSession(): SessionFixture {
  const csrf = createCsrfToken();
  const row = {
    id: "unit-mr-session-id",
    userId: "unit-mr-user-id",
    tokenHash: "unit-mr-token-hash",
    csrfTokenHash: csrf.digest,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    lastSeenAt: new Date("2026-01-01T00:00:00.000Z"),
    expiresAt: FUTURE,
    revokedAt: null,
  };
  const fakeDb = {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [row],
        }),
      }),
    }),
  } as unknown as Database;
  const context = createAuthContext({ db: fakeDb, logger: silentLogger });
  setAuthRuntime({ context, secureCookies: false });
  return { cookie: `${SESSION_COOKIE_NAME}=${SESSION_TOKEN}`, csrfToken: csrf.token };
}

export interface WriteRequestOptions {
  readonly method: "POST" | "DELETE";
  readonly path: string;
  readonly requestId: string;
  readonly cookie?: string;
  readonly csrfToken?: string;
  readonly body?: unknown;
}

export function writeRequest(options: WriteRequestOptions): Request {
  const headers: Record<string, string> = { "X-Request-Id": options.requestId };
  if (options.cookie !== undefined) {
    headers["Cookie"] = options.cookie;
  }
  if (options.csrfToken !== undefined) {
    headers["X-CSRF-Token"] = options.csrfToken;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  return new Request(`http://localhost${options.path}`, {
    method: options.method,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

export async function expectError(
  response: Response,
  status: number,
  code: string,
  requestId: string,
): Promise<void> {
  const body = (await response.json()) as { error: Record<string, unknown> };
  expect(response.status).toBe(status);
  expect(response.headers.get("X-Request-Id")).toBe(requestId);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("Set-Cookie")).toBeNull();
  expect(Object.keys(body)).toEqual(["error"]);
  expect(Object.keys(body.error)).toEqual(["code", "message", "requestId"]);
  expect(body.error["code"]).toBe(code);
  expect(body.error["requestId"]).toBe(requestId);
  expect(typeof body.error["message"]).toBe("string");
  expect(body.error["message"]).not.toBe("");
}

export const CREATE_BODY = { branch_id: "br-1" };
export const ASSIGN_BODY = { assignee_id: "user-2" };
export const MERGE_BODY = { expected_main_revision_token: "tok-1", client_request_id: "req-1" };
export const COLLABORATOR_BODY = { user_id: "user-2" };

export interface EndpointCall {
  readonly name: string;
  readonly method: "POST" | "DELETE";
  readonly path: string;
  readonly body?: unknown;
  readonly params: Record<string, string>;
  call: (request: Request) => Promise<Response>;
}

export function mrEndpointCalls(): readonly EndpointCall[] {
  return [
    {
      name: "create mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests",
      body: CREATE_BODY,
      params: { slug: "demo" },
      call: (request) => createMrRoute(request, { params: Promise.resolve({ slug: "demo" }) }),
    },
    {
      name: "assign mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/assign",
      body: ASSIGN_BODY,
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        assignMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "reject assignment",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/reject-assignment",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        rejectAssignmentRoute(request, {
          params: Promise.resolve({ slug: "demo", mrId: "mr-1" }),
        }),
    },
    {
      name: "request changes",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/request-changes",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        requestChangesRoute(request, {
          params: Promise.resolve({ slug: "demo", mrId: "mr-1" }),
        }),
    },
    {
      name: "resubmit mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/resubmit",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        resubmitMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "approve mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/approve",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        approveMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "resolve conflict",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/resolve-conflict",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        resolveConflictRoute(request, {
          params: Promise.resolve({ slug: "demo", mrId: "mr-1" }),
        }),
    },
    {
      name: "merge mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/merge",
      body: MERGE_BODY,
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        mergeMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "close mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/close",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        closeMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "withdraw mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/withdraw",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        withdrawMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "unassign mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/unassign",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        unassignMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "return mr",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/return",
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        returnMrRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "add collaborator",
      method: "POST",
      path: "/api/projects/demo/merge-requests/mr-1/collaborators",
      body: COLLABORATOR_BODY,
      params: { slug: "demo", mrId: "mr-1" },
      call: (request) =>
        addCollaboratorRoute(request, { params: Promise.resolve({ slug: "demo", mrId: "mr-1" }) }),
    },
    {
      name: "remove collaborator",
      method: "DELETE",
      path: "/api/projects/demo/merge-requests/mr-1/collaborators/user-2",
      params: { slug: "demo", mrId: "mr-1", userId: "user-2" },
      call: (request) =>
        removeCollaboratorRoute(request, {
          params: Promise.resolve({ slug: "demo", mrId: "mr-1", userId: "user-2" }),
        }),
    },
  ];
}
