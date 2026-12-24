import { afterAll, beforeAll } from "vitest";

import type { DatabaseHandle } from "@db/client";

import { closeServiceDatabase } from "@server/services";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { POST as createMrRoute } from "../../../app/api/projects/[slug]/merge-requests/route";
import { POST as assignMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/assign/route";

import { POST as addCollaboratorRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/collaborators/route";
import { DELETE as removeCollaboratorRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/collaborators/[userId]/route";

import {
  acquireSerializationLock,
  connectTestDatabase,
  probeDatabase,
  reportSkip,
} from "../support/database";
import {
  acquireContentSerializationLock,
  cleanupMrRoutePrefix,
  createMrRoutePrefix,
  installRouteRuntime,
  paramsOf,
  seedScenario,
  writeRequest,
  type AuthHeaders,
  type MrScenario,
} from "./support";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
export { probe };

type MrRoute = (
  request: Request,
  context: { params: Promise<{ slug: string; mrId: string }> },
) => Promise<Response>;

let counter = 0;
function nextRid(prefix: string, label: string): string {
  counter += 1;
  return `${prefix}-rid-${label}-${counter}`;
}

export interface ActionsHarness {
  database(): DatabaseHandle;
  runtime(): ReturnType<typeof installRouteRuntime>;
  seed(label: string, options?: Parameters<typeof seedScenario>[2]): Promise<MrScenario>;
  nextRid(prefix: string, label: string): string;
  postCreate(
    fixture: MrScenario,
    auth: AuthHeaders,
    body: unknown,
    requestId: string,
  ): Promise<Response>;
  postAction(
    route: MrRoute,
    fixture: MrScenario,
    mrId: string,
    action: string,
    auth: AuthHeaders,
    requestId: string,
  ): Promise<Response>;
  postAssign(
    fixture: MrScenario,
    mrId: string,
    auth: AuthHeaders,
    assigneeId: string,
    requestId: string,
  ): Promise<Response>;
  postCollaborator(
    fixture: MrScenario,
    mrId: string,
    auth: AuthHeaders,
    userId: string,
    requestId: string,
  ): Promise<Response>;
  deleteCollaborator(
    fixture: MrScenario,
    mrId: string,
    userId: string,
    auth: AuthHeaders,
    requestId: string,
  ): Promise<Response>;
}

export function useActionsHarness(): ActionsHarness {
  const prefixes: string[] = [];
  let handle: DatabaseHandle | undefined;
  let context: ReturnType<typeof installRouteRuntime> | undefined;
  let releaseContent: (() => Promise<void>) | undefined;
  let releasePrefix: (() => Promise<void>) | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  function runtime(): ReturnType<typeof installRouteRuntime> {
    if (context === undefined) {
      throw new Error("写路由运行时未装配");
    }
    return context;
  }

  async function seed(
    label: string,
    options: Parameters<typeof seedScenario>[2] = {},
  ): Promise<MrScenario> {
    const prefix = createMrRoutePrefix(label);
    prefixes.push(prefix);
    return seedScenario(database().db, prefix, options);
  }

  function postCreate(
    fixture: MrScenario,
    auth: AuthHeaders,
    body: unknown,
    requestId: string,
  ): Promise<Response> {
    return createMrRoute(
      writeRequest({
        method: "POST",
        path: `/api/projects/${encodeURIComponent(fixture.slug)}/merge-requests`,
        requestId,
        auth,
        body,
      }),
      paramsOf({ slug: fixture.slug }),
    );
  }

  function postAction(
    route: MrRoute,
    fixture: MrScenario,
    mrId: string,
    action: string,
    auth: AuthHeaders,
    requestId: string,
  ): Promise<Response> {
    return route(
      writeRequest({
        method: "POST",
        path: `/api/projects/${encodeURIComponent(fixture.slug)}/merge-requests/${encodeURIComponent(mrId)}/${action}`,
        requestId,
        auth,
      }),
      paramsOf({ slug: fixture.slug, mrId }),
    );
  }

  function postAssign(
    fixture: MrScenario,
    mrId: string,
    auth: AuthHeaders,
    assigneeId: string,
    requestId: string,
  ): Promise<Response> {
    return assignMrRoute(
      writeRequest({
        method: "POST",
        path: `/api/projects/${encodeURIComponent(fixture.slug)}/merge-requests/${encodeURIComponent(mrId)}/assign`,
        requestId,
        auth,
        body: { assignee_id: assigneeId },
      }),
      paramsOf({ slug: fixture.slug, mrId }),
    );
  }

  function postCollaborator(
    fixture: MrScenario,
    mrId: string,
    auth: AuthHeaders,
    userId: string,
    requestId: string,
  ): Promise<Response> {
    return addCollaboratorRoute(
      writeRequest({
        method: "POST",
        path: `/api/projects/${encodeURIComponent(fixture.slug)}/merge-requests/${encodeURIComponent(mrId)}/collaborators`,
        requestId,
        auth,
        body: { user_id: userId },
      }),
      paramsOf({ slug: fixture.slug, mrId }),
    );
  }

  function deleteCollaborator(
    fixture: MrScenario,
    mrId: string,
    userId: string,
    auth: AuthHeaders,
    requestId: string,
  ): Promise<Response> {
    return removeCollaboratorRoute(
      writeRequest({
        method: "DELETE",
        path: `/api/projects/${encodeURIComponent(fixture.slug)}/merge-requests/${encodeURIComponent(mrId)}/collaborators/${encodeURIComponent(userId)}`,
        requestId,
        auth,
      }),
      paramsOf({ slug: fixture.slug, mrId, userId }),
    );
  }

  beforeAll(async () => {
    handle = connectTestDatabase(probe.available ? probe.url : "");
    releaseContent = await acquireContentSerializationLock(handle);
    releasePrefix = await acquireSerializationLock(handle);
    context = installRouteRuntime(database().db);
  }, 30_000);

  afterAll(async () => {
    setAuthRuntime(null);
    if (handle !== undefined) {
      for (const prefix of prefixes) {
        await cleanupMrRoutePrefix(handle, prefix);
      }
      await releasePrefix?.();
      await releaseContent?.();
      await handle.pool.end();
    }
    await closeServiceDatabase();
  }, 60_000);

  return {
    database,
    runtime,
    seed,
    nextRid,
    postCreate,
    postAction,
    postAssign,
    postCollaborator,
    deleteCollaborator,
  };
}
