import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { ERROR_CODES } from "@server/http";
import { closeServiceDatabase } from "@server/services";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { POST as createMrRoute } from "../../../app/api/projects/[slug]/merge-requests/route";
import { POST as assignMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/assign/route";
import { POST as rejectAssignmentRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/reject-assignment/route";
import { POST as requestChangesRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/request-changes/route";
import { POST as resubmitMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/resubmit/route";
import { POST as approveMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/approve/route";
import { POST as resolveConflictRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/resolve-conflict/route";
import { POST as closeMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/close/route";
import { POST as withdrawMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/withdraw/route";
import { POST as unassignMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/unassign/route";
import { POST as returnMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/return/route";
import { POST as addCollaboratorRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/collaborators/route";
import { DELETE as removeCollaboratorRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/collaborators/[userId]/route";

import {
  acquireSerializationLock,
  connectTestDatabase,
  probeDatabase,
  reportSkip,
} from "../support/database";
import {
  STATUS_APPROVED_CONFLICTED,
  STATUS_APPROVED_PENDING_MERGE,
  STATUS_APPROVED_SELF,
  STATUS_AWAITING_AUTHOR,
  STATUS_CLOSED,
  STATUS_IN_REVIEW,
  STATUS_PENDING,
  acquireContentSerializationLock,
  authFor,
  cleanupMrRoutePrefix,
  collaboratorIds,
  createMrRoutePrefix,
  expectActionBody,
  expectRouteError,
  expectSuccessHeaders,
  installRouteRuntime,
  mrRow,
  paramsOf,
  readJsonRecord,
  seedMr,
  seedScenario,
  writeRequest,
  type AuthHeaders,
  type MrScenario,
} from "./support";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

type MrRoute = (
  request: Request,
  context: { params: Promise<{ slug: string; mrId: string }> },
) => Promise<Response>;

let counter = 0;
function nextRid(prefix: string, label: string): string {
  counter += 1;
  return `${prefix}-rid-${label}-${counter}`;
}

suite("MR 写路由：动作端点", () => {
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

  it("创建 MR：T1 待指派、T2 自审，失败覆盖 403 / 404 / active_mr_exists", async () => {
    const fixture = await seed("create");
    const authorAuth = await authFor(runtime(), fixture.authorId);
    const outsiderAuth = await authFor(runtime(), fixture.outsiderId);

    const rid = nextRid(fixture.prefix, "create-ok");
    const created = await postCreate(fixture, authorAuth, { branch_id: fixture.branchId }, rid);
    expectSuccessHeaders(created, rid);
    expect(created.status).toBe(200);
    const body = await readJsonRecord(created);
    expectActionBody(body, {
      projectId: fixture.projectId,
      status: STATUS_PENDING,
      roundNumber: 1,
      assigneeId: null,
      selfReview: false,
    });
    expect(body["was_self_review"]).toBe(false);
    expect(body["close_reason"]).toBeNull();
    expect(body["collaborator_ids"]).toEqual([]);
    const mr = await mrRow(database().db, String(body["mr_id"]));
    expect(mr?.status).toBe(STATUS_PENDING);
    expect(mr?.authorId).toBe(fixture.authorId);

    const forbiddenRid = nextRid(fixture.prefix, "create-forbidden");
    const forbidden = await postCreate(
      fixture,
      outsiderAuth,
      { branch_id: fixture.branchId },
      forbiddenRid,
    );
    await expectRouteError(forbidden, 403, ERROR_CODES.forbidden, forbiddenRid);

    const missingBranchRid = nextRid(fixture.prefix, "create-missing-branch");
    const missingBranch = await postCreate(
      fixture,
      authorAuth,
      { branch_id: `${fixture.prefix}-missing-branch` },
      missingBranchRid,
    );
    await expectRouteError(missingBranch, 404, ERROR_CODES.not_found, missingBranchRid);

    const missingProjectRid = nextRid(fixture.prefix, "create-missing-project");
    const missingProject = await postCreate(
      { ...fixture, slug: `${fixture.prefix}-missing-slug` },
      authorAuth,
      { branch_id: fixture.branchId },
      missingProjectRid,
    );
    await expectRouteError(missingProject, 404, ERROR_CODES.not_found, missingProjectRid);

    const solo = await seed("create-solo", { solo: true });
    const soloOwnerAuth = await authFor(runtime(), solo.ownerId);
    const soloRid = nextRid(solo.prefix, "create-solo");
    const soloCreated = await postCreate(
      solo,
      soloOwnerAuth,
      { branch_id: solo.branchId },
      soloRid,
    );
    expectSuccessHeaders(soloCreated, soloRid);
    expect(soloCreated.status).toBe(200);
    const soloBody = await readJsonRecord(soloCreated);
    expectActionBody(soloBody, {
      projectId: solo.projectId,
      status: STATUS_APPROVED_SELF,
      roundNumber: 1,
      assigneeId: null,
      selfReview: true,
    });
    expect(soloBody["was_self_review"]).toBe(true);

    const activeRid = nextRid(solo.prefix, "create-active");
    const active = await postCreate(solo, soloOwnerAuth, { branch_id: solo.branchId }, activeRid);
    await expectRouteError(active, 409, ERROR_CODES.active_mr_exists, activeRid);
  });

  it("指派 / 改派：T3 与 T15 成功，失败覆盖 assignee_invalid / 403 / 404 / 409", async () => {
    const fixture = await seed("assign");
    const authorAuth = await authFor(runtime(), fixture.authorId);
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const outsiderAuth = await authFor(runtime(), fixture.outsiderId);

    const created = await postCreate(
      fixture,
      authorAuth,
      { branch_id: fixture.branchId },
      nextRid(fixture.prefix, "create-for-assign"),
    );
    expect(created.status).toBe(200);
    const mrId = String((await readJsonRecord(created))["mr_id"]);

    const assignRid = nextRid(fixture.prefix, "assign-t3");
    const assigned = await postAssign(fixture, mrId, ownerAuth, fixture.reviewerId, assignRid);
    expectSuccessHeaders(assigned, assignRid);
    expect(assigned.status).toBe(200);
    expectActionBody(await readJsonRecord(assigned), {
      projectId: fixture.projectId,
      status: STATUS_IN_REVIEW,
      roundNumber: 1,
      assigneeId: fixture.reviewerId,
    });

    const reassignRid = nextRid(fixture.prefix, "assign-t15");
    const reassigned = await postAssign(fixture, mrId, ownerAuth, fixture.reviewer2Id, reassignRid);
    expectSuccessHeaders(reassigned, reassignRid);
    expect(reassigned.status).toBe(200);
    expectActionBody(await readJsonRecord(reassigned), {
      projectId: fixture.projectId,
      status: STATUS_IN_REVIEW,
      roundNumber: 1,
      assigneeId: fixture.reviewer2Id,
    });

    const pendingTwo = await postCreate(
      fixture,
      authorAuth,
      { branch_id: fixture.branchId },
      nextRid(fixture.prefix, "create-pending-two"),
    );
    expect(pendingTwo.status).toBe(200);
    const pendingMrId = String((await readJsonRecord(pendingTwo))["mr_id"]);

    const authorCandidateRid = nextRid(fixture.prefix, "assign-author-candidate");
    const authorCandidate = await postAssign(
      fixture,
      pendingMrId,
      ownerAuth,
      fixture.authorId,
      authorCandidateRid,
    );
    await expectRouteError(authorCandidate, 400, ERROR_CODES.assignee_invalid, authorCandidateRid);

    const outsiderCandidateRid = nextRid(fixture.prefix, "assign-outsider-candidate");
    const outsiderCandidate = await postAssign(
      fixture,
      pendingMrId,
      ownerAuth,
      fixture.outsiderId,
      outsiderCandidateRid,
    );
    await expectRouteError(
      outsiderCandidate,
      400,
      ERROR_CODES.assignee_invalid,
      outsiderCandidateRid,
    );

    const forbiddenRid = nextRid(fixture.prefix, "assign-forbidden");
    const forbidden = await postAssign(
      fixture,
      pendingMrId,
      authorAuth,
      fixture.reviewerId,
      forbiddenRid,
    );
    await expectRouteError(forbidden, 403, ERROR_CODES.forbidden, forbiddenRid);

    const missingRid = nextRid(fixture.prefix, "assign-missing");
    const missing = await postAssign(
      fixture,
      `${fixture.prefix}-missing-mr`,
      ownerAuth,
      fixture.reviewerId,
      missingRid,
    );
    await expectRouteError(missing, 404, ERROR_CODES.not_found, missingRid);

    const outsiderRid = nextRid(fixture.prefix, "assign-outsider");
    const outsider = await postAssign(
      fixture,
      pendingMrId,
      outsiderAuth,
      fixture.reviewerId,
      outsiderRid,
    );
    await expectRouteError(outsider, 404, ERROR_CODES.not_found, outsiderRid);

    const closedId = `${fixture.prefix}-mr-closed`;
    await seedMr(database().db, {
      id: closedId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_CLOSED,
    });
    const closedRid = nextRid(fixture.prefix, "assign-closed");
    const closed = await postAssign(fixture, closedId, ownerAuth, fixture.reviewerId, closedRid);
    await expectRouteError(closed, 409, ERROR_CODES.invalid_transition, closedRid, {
      status: STATUS_CLOSED,
    });
  });

  it("拒绝指派 T4：成功与 403 / 404 / 409", async () => {
    const fixture = await seed("reject");
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const reviewerAuth = await authFor(runtime(), fixture.reviewerId);
    const outsiderAuth = await authFor(runtime(), fixture.outsiderId);

    const mrId = `${fixture.prefix}-mr`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_IN_REVIEW,
      assigneeId: fixture.reviewerId,
    });

    const rid = nextRid(fixture.prefix, "reject-ok");
    const ok = await postAction(
      rejectAssignmentRoute,
      fixture,
      mrId,
      "reject-assignment",
      reviewerAuth,
      rid,
    );
    expectSuccessHeaders(ok, rid);
    expect(ok.status).toBe(200);
    expectActionBody(await readJsonRecord(ok), {
      projectId: fixture.projectId,
      status: STATUS_PENDING,
      roundNumber: 1,
      assigneeId: null,
    });

    const forbiddenId = `${fixture.prefix}-mr-forbidden`;
    await seedMr(database().db, {
      id: forbiddenId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_IN_REVIEW,
      assigneeId: fixture.reviewerId,
    });
    const forbiddenRid = nextRid(fixture.prefix, "reject-forbidden");
    const forbidden = await postAction(
      rejectAssignmentRoute,
      fixture,
      forbiddenId,
      "reject-assignment",
      ownerAuth,
      forbiddenRid,
    );
    await expectRouteError(forbidden, 403, ERROR_CODES.forbidden, forbiddenRid);

    const outsiderRid = nextRid(fixture.prefix, "reject-outsider");
    const outsider = await postAction(
      rejectAssignmentRoute,
      fixture,
      forbiddenId,
      "reject-assignment",
      outsiderAuth,
      outsiderRid,
    );
    await expectRouteError(outsider, 404, ERROR_CODES.not_found, outsiderRid);

    const pendingId = `${fixture.prefix}-mr-pending`;
    await seedMr(database().db, {
      id: pendingId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_PENDING,
    });
    const transitionRid = nextRid(fixture.prefix, "reject-transition");
    const transition = await postAction(
      rejectAssignmentRoute,
      fixture,
      pendingId,
      "reject-assignment",
      ownerAuth,
      transitionRid,
    );
    await expectRouteError(transition, 409, ERROR_CODES.invalid_transition, transitionRid, {
      status: STATUS_PENDING,
    });
  });

  it("请求修改 T5：成功与 403 / 409", async () => {
    const fixture = await seed("request-changes");
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const reviewerAuth = await authFor(runtime(), fixture.reviewerId);

    const mrId = `${fixture.prefix}-mr`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_IN_REVIEW,
      assigneeId: fixture.reviewerId,
    });

    const rid = nextRid(fixture.prefix, "request-changes-ok");
    const ok = await postAction(
      requestChangesRoute,
      fixture,
      mrId,
      "request-changes",
      reviewerAuth,
      rid,
    );
    expectSuccessHeaders(ok, rid);
    expect(ok.status).toBe(200);
    expectActionBody(await readJsonRecord(ok), {
      projectId: fixture.projectId,
      status: STATUS_AWAITING_AUTHOR,
      roundNumber: 1,
      assigneeId: fixture.reviewerId,
    });

    const repeatRid = nextRid(fixture.prefix, "request-changes-repeat");
    const repeat = await postAction(
      requestChangesRoute,
      fixture,
      mrId,
      "request-changes",
      reviewerAuth,
      repeatRid,
    );
    await expectRouteError(repeat, 409, ERROR_CODES.invalid_transition, repeatRid, {
      status: STATUS_AWAITING_AUTHOR,
    });

    const otherId = `${fixture.prefix}-mr-other`;
    await seedMr(database().db, {
      id: otherId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_IN_REVIEW,
      assigneeId: fixture.reviewerId,
    });
    const forbiddenRid = nextRid(fixture.prefix, "request-changes-forbidden");
    const forbidden = await postAction(
      requestChangesRoute,
      fixture,
      otherId,
      "request-changes",
      ownerAuth,
      forbiddenRid,
    );
    await expectRouteError(forbidden, 403, ERROR_CODES.forbidden, forbiddenRid);
  });

  it("重新提交 T6：成功与 403 / 404 / 409", async () => {
    const fixture = await seed("resubmit");
    const authorAuth = await authFor(runtime(), fixture.authorId);
    const reviewerAuth = await authFor(runtime(), fixture.reviewerId);
    const outsiderAuth = await authFor(runtime(), fixture.outsiderId);

    const mrId = `${fixture.prefix}-mr`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_AWAITING_AUTHOR,
      assigneeId: fixture.reviewerId,
    });

    const rid = nextRid(fixture.prefix, "resubmit-ok");
    const ok = await postAction(resubmitMrRoute, fixture, mrId, "resubmit", authorAuth, rid);
    expectSuccessHeaders(ok, rid);
    expect(ok.status).toBe(200);
    expectActionBody(await readJsonRecord(ok), {
      projectId: fixture.projectId,
      status: STATUS_IN_REVIEW,
      roundNumber: 2,
      assigneeId: fixture.reviewerId,
    });

    const repeatRid = nextRid(fixture.prefix, "resubmit-repeat");
    const repeat = await postAction(
      resubmitMrRoute,
      fixture,
      mrId,
      "resubmit",
      authorAuth,
      repeatRid,
    );
    await expectRouteError(repeat, 409, ERROR_CODES.invalid_transition, repeatRid, {
      status: STATUS_IN_REVIEW,
    });

    const otherId = `${fixture.prefix}-mr-other`;
    await seedMr(database().db, {
      id: otherId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_AWAITING_AUTHOR,
      assigneeId: fixture.reviewerId,
    });
    const forbiddenRid = nextRid(fixture.prefix, "resubmit-forbidden");
    const forbidden = await postAction(
      resubmitMrRoute,
      fixture,
      otherId,
      "resubmit",
      reviewerAuth,
      forbiddenRid,
    );
    await expectRouteError(forbidden, 403, ERROR_CODES.forbidden, forbiddenRid);

    const outsiderRid = nextRid(fixture.prefix, "resubmit-outsider");
    const outsider = await postAction(
      resubmitMrRoute,
      fixture,
      otherId,
      "resubmit",
      outsiderAuth,
      outsiderRid,
    );
    await expectRouteError(outsider, 404, ERROR_CODES.not_found, outsiderRid);
  });

  it("通过 T7：成功与 403 / 404 / 409", async () => {
    const fixture = await seed("approve");
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const reviewerAuth = await authFor(runtime(), fixture.reviewerId);
    const outsiderAuth = await authFor(runtime(), fixture.outsiderId);

    const mrId = `${fixture.prefix}-mr`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_IN_REVIEW,
      assigneeId: fixture.reviewerId,
    });

    const rid = nextRid(fixture.prefix, "approve-ok");
    const ok = await postAction(approveMrRoute, fixture, mrId, "approve", reviewerAuth, rid);
    expectSuccessHeaders(ok, rid);
    expect(ok.status).toBe(200);
    const body = await readJsonRecord(ok);
    expectActionBody(body, {
      projectId: fixture.projectId,
      status: STATUS_APPROVED_PENDING_MERGE,
      roundNumber: 1,
      assigneeId: fixture.reviewerId,
      selfReview: false,
    });
    expect(body["close_reason"]).toBeNull();

    const repeatRid = nextRid(fixture.prefix, "approve-repeat");
    const repeat = await postAction(
      approveMrRoute,
      fixture,
      mrId,
      "approve",
      reviewerAuth,
      repeatRid,
    );
    await expectRouteError(repeat, 409, ERROR_CODES.invalid_transition, repeatRid, {
      status: STATUS_APPROVED_PENDING_MERGE,
    });

    const otherId = `${fixture.prefix}-mr-other`;
    await seedMr(database().db, {
      id: otherId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_IN_REVIEW,
      assigneeId: fixture.reviewerId,
    });
    const forbiddenRid = nextRid(fixture.prefix, "approve-forbidden");
    const forbidden = await postAction(
      approveMrRoute,
      fixture,
      otherId,
      "approve",
      ownerAuth,
      forbiddenRid,
    );
    await expectRouteError(forbidden, 403, ERROR_CODES.forbidden, forbiddenRid);

    const outsiderRid = nextRid(fixture.prefix, "approve-outsider");
    const outsider = await postAction(
      approveMrRoute,
      fixture,
      otherId,
      "approve",
      outsiderAuth,
      outsiderRid,
    );
    await expectRouteError(outsider, 404, ERROR_CODES.not_found, outsiderRid);
  });

  it("解决冲突 T9：成功与 403 / 404 / 409", async () => {
    const fixture = await seed("resolve-conflict");
    const authorAuth = await authFor(runtime(), fixture.authorId);
    const reviewerAuth = await authFor(runtime(), fixture.reviewerId);
    const outsiderAuth = await authFor(runtime(), fixture.outsiderId);

    const mrId = `${fixture.prefix}-mr`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_APPROVED_CONFLICTED,
      roundNumber: 2,
      assigneeId: fixture.reviewerId,
      approvedBaseToken: `${fixture.prefix}-token-1`,
    });

    const rid = nextRid(fixture.prefix, "resolve-ok");
    const ok = await postAction(
      resolveConflictRoute,
      fixture,
      mrId,
      "resolve-conflict",
      authorAuth,
      rid,
    );
    expectSuccessHeaders(ok, rid);
    expect(ok.status).toBe(200);
    expectActionBody(await readJsonRecord(ok), {
      projectId: fixture.projectId,
      status: STATUS_IN_REVIEW,
      roundNumber: 3,
      assigneeId: fixture.reviewerId,
    });

    const repeatRid = nextRid(fixture.prefix, "resolve-repeat");
    const repeat = await postAction(
      resolveConflictRoute,
      fixture,
      mrId,
      "resolve-conflict",
      authorAuth,
      repeatRid,
    );
    await expectRouteError(repeat, 409, ERROR_CODES.invalid_transition, repeatRid, {
      status: STATUS_IN_REVIEW,
    });

    const otherId = `${fixture.prefix}-mr-other`;
    await seedMr(database().db, {
      id: otherId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_APPROVED_CONFLICTED,
      roundNumber: 2,
      assigneeId: fixture.reviewerId,
    });
    const forbiddenRid = nextRid(fixture.prefix, "resolve-forbidden");
    const forbidden = await postAction(
      resolveConflictRoute,
      fixture,
      otherId,
      "resolve-conflict",
      reviewerAuth,
      forbiddenRid,
    );
    await expectRouteError(forbidden, 403, ERROR_CODES.forbidden, forbiddenRid);

    const outsiderRid = nextRid(fixture.prefix, "resolve-outsider");
    const outsider = await postAction(
      resolveConflictRoute,
      fixture,
      otherId,
      "resolve-conflict",
      outsiderAuth,
      outsiderRid,
    );
    await expectRouteError(outsider, 404, ERROR_CODES.not_found, outsiderRid);
  });

  it("关闭 T12：成功与 403 / 404 / 409", async () => {
    const fixture = await seed("close");
    const authorAuth = await authFor(runtime(), fixture.authorId);
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const outsiderAuth = await authFor(runtime(), fixture.outsiderId);

    const mrId = `${fixture.prefix}-mr`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_PENDING,
    });

    const rid = nextRid(fixture.prefix, "close-ok");
    const ok = await postAction(closeMrRoute, fixture, mrId, "close", ownerAuth, rid);
    expectSuccessHeaders(ok, rid);
    expect(ok.status).toBe(200);
    const body = await readJsonRecord(ok);
    expectActionBody(body, {
      projectId: fixture.projectId,
      status: STATUS_CLOSED,
      roundNumber: 1,
      assigneeId: null,
    });
    expect(body["close_reason"]).toBe("owner_closed");

    const repeatRid = nextRid(fixture.prefix, "close-repeat");
    const repeat = await postAction(closeMrRoute, fixture, mrId, "close", ownerAuth, repeatRid);
    await expectRouteError(repeat, 409, ERROR_CODES.invalid_transition, repeatRid, {
      status: STATUS_CLOSED,
    });

    const otherId = `${fixture.prefix}-mr-other`;
    await seedMr(database().db, {
      id: otherId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_PENDING,
    });
    const forbiddenRid = nextRid(fixture.prefix, "close-forbidden");
    const forbidden = await postAction(
      closeMrRoute,
      fixture,
      otherId,
      "close",
      authorAuth,
      forbiddenRid,
    );
    await expectRouteError(forbidden, 403, ERROR_CODES.forbidden, forbiddenRid);

    const outsiderRid = nextRid(fixture.prefix, "close-outsider");
    const outsider = await postAction(
      closeMrRoute,
      fixture,
      otherId,
      "close",
      outsiderAuth,
      outsiderRid,
    );
    await expectRouteError(outsider, 404, ERROR_CODES.not_found, outsiderRid);
  });

  it("撤回 T13：成功与 403 / 404 / 409", async () => {
    const fixture = await seed("withdraw");
    const authorAuth = await authFor(runtime(), fixture.authorId);
    const reviewerAuth = await authFor(runtime(), fixture.reviewerId);
    const outsiderAuth = await authFor(runtime(), fixture.outsiderId);

    const mrId = `${fixture.prefix}-mr`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_IN_REVIEW,
      assigneeId: fixture.reviewerId,
    });

    const rid = nextRid(fixture.prefix, "withdraw-ok");
    const ok = await postAction(withdrawMrRoute, fixture, mrId, "withdraw", authorAuth, rid);
    expectSuccessHeaders(ok, rid);
    expect(ok.status).toBe(200);
    const body = await readJsonRecord(ok);
    expectActionBody(body, {
      projectId: fixture.projectId,
      status: STATUS_CLOSED,
      roundNumber: 1,
      assigneeId: fixture.reviewerId,
    });
    expect(body["close_reason"]).toBe("author_withdrawn");

    const repeatRid = nextRid(fixture.prefix, "withdraw-repeat");
    const repeat = await postAction(
      withdrawMrRoute,
      fixture,
      mrId,
      "withdraw",
      authorAuth,
      repeatRid,
    );
    await expectRouteError(repeat, 409, ERROR_CODES.invalid_transition, repeatRid, {
      status: STATUS_CLOSED,
    });

    const otherId = `${fixture.prefix}-mr-other`;
    await seedMr(database().db, {
      id: otherId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_IN_REVIEW,
      assigneeId: fixture.reviewerId,
    });
    const forbiddenRid = nextRid(fixture.prefix, "withdraw-forbidden");
    const forbidden = await postAction(
      withdrawMrRoute,
      fixture,
      otherId,
      "withdraw",
      reviewerAuth,
      forbiddenRid,
    );
    await expectRouteError(forbidden, 403, ERROR_CODES.forbidden, forbiddenRid);

    const outsiderRid = nextRid(fixture.prefix, "withdraw-outsider");
    const outsider = await postAction(
      withdrawMrRoute,
      fixture,
      otherId,
      "withdraw",
      outsiderAuth,
      outsiderRid,
    );
    await expectRouteError(outsider, 404, ERROR_CODES.not_found, outsiderRid);

    const solo = await seed("withdraw-solo", { solo: true });
    const soloOwnerAuth = await authFor(runtime(), solo.ownerId);
    const soloMrId = `${solo.prefix}-mr`;
    await seedMr(database().db, {
      id: soloMrId,
      projectId: solo.projectId,
      authorId: solo.ownerId,
      branchId: solo.branchId,
      status: STATUS_APPROVED_SELF,
      wasSelfReview: true,
    });
    const selfRid = nextRid(solo.prefix, "withdraw-self");
    const self = await postAction(
      withdrawMrRoute,
      solo,
      soloMrId,
      "withdraw",
      soloOwnerAuth,
      selfRid,
    );
    await expectRouteError(self, 409, ERROR_CODES.invalid_transition, selfRid, {
      status: STATUS_APPROVED_SELF,
    });
  });

  it("撤销指派 T14：成功与 403 / 404 / 409", async () => {
    const fixture = await seed("unassign");
    const authorAuth = await authFor(runtime(), fixture.authorId);
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const outsiderAuth = await authFor(runtime(), fixture.outsiderId);

    const mrId = `${fixture.prefix}-mr`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_IN_REVIEW,
      assigneeId: fixture.reviewerId,
    });

    const rid = nextRid(fixture.prefix, "unassign-ok");
    const ok = await postAction(unassignMrRoute, fixture, mrId, "unassign", ownerAuth, rid);
    expectSuccessHeaders(ok, rid);
    expect(ok.status).toBe(200);
    expectActionBody(await readJsonRecord(ok), {
      projectId: fixture.projectId,
      status: STATUS_PENDING,
      roundNumber: 1,
      assigneeId: null,
    });

    const otherId = `${fixture.prefix}-mr-other`;
    await seedMr(database().db, {
      id: otherId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_IN_REVIEW,
      assigneeId: fixture.reviewerId,
    });

    const forbiddenRid = nextRid(fixture.prefix, "unassign-forbidden");
    const forbidden = await postAction(
      unassignMrRoute,
      fixture,
      otherId,
      "unassign",
      authorAuth,
      forbiddenRid,
    );
    await expectRouteError(forbidden, 403, ERROR_CODES.forbidden, forbiddenRid);

    const ownerAuthorId = `${fixture.prefix}-mr-owner-author`;
    await seedMr(database().db, {
      id: ownerAuthorId,
      projectId: fixture.projectId,
      authorId: fixture.ownerId,
      branchId: fixture.ownerBranchId,
      status: STATUS_IN_REVIEW,
      assigneeId: fixture.reviewerId,
    });
    const ownerAuthorRid = nextRid(fixture.prefix, "unassign-owner-author");
    const ownerAuthor = await postAction(
      unassignMrRoute,
      fixture,
      ownerAuthorId,
      "unassign",
      ownerAuth,
      ownerAuthorRid,
    );
    await expectRouteError(ownerAuthor, 403, ERROR_CODES.forbidden, ownerAuthorRid);

    const pendingId = `${fixture.prefix}-mr-pending`;
    await seedMr(database().db, {
      id: pendingId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_PENDING,
    });
    const transitionRid = nextRid(fixture.prefix, "unassign-transition");
    const transition = await postAction(
      unassignMrRoute,
      fixture,
      pendingId,
      "unassign",
      ownerAuth,
      transitionRid,
    );
    await expectRouteError(transition, 409, ERROR_CODES.invalid_transition, transitionRid, {
      status: STATUS_PENDING,
    });

    const outsiderRid = nextRid(fixture.prefix, "unassign-outsider");
    const outsider = await postAction(
      unassignMrRoute,
      fixture,
      otherId,
      "unassign",
      outsiderAuth,
      outsiderRid,
    );
    await expectRouteError(outsider, 404, ERROR_CODES.not_found, outsiderRid);
  });

  it("退回 T16：成功与 403 / 404 / 409", async () => {
    const fixture = await seed("return");
    const authorAuth = await authFor(runtime(), fixture.authorId);
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const outsiderAuth = await authFor(runtime(), fixture.outsiderId);

    const mrId = `${fixture.prefix}-mr`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_APPROVED_PENDING_MERGE,
      assigneeId: fixture.reviewerId,
      approvedBaseToken: fixture.initialMainToken,
    });

    const rid = nextRid(fixture.prefix, "return-ok");
    const ok = await postAction(returnMrRoute, fixture, mrId, "return", ownerAuth, rid);
    expectSuccessHeaders(ok, rid);
    expect(ok.status).toBe(200);
    expectActionBody(await readJsonRecord(ok), {
      projectId: fixture.projectId,
      status: STATUS_IN_REVIEW,
      roundNumber: 2,
      assigneeId: fixture.reviewerId,
    });

    const repeatRid = nextRid(fixture.prefix, "return-repeat");
    const repeat = await postAction(returnMrRoute, fixture, mrId, "return", ownerAuth, repeatRid);
    await expectRouteError(repeat, 409, ERROR_CODES.invalid_transition, repeatRid, {
      status: STATUS_IN_REVIEW,
    });

    const otherId = `${fixture.prefix}-mr-other`;
    await seedMr(database().db, {
      id: otherId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_APPROVED_PENDING_MERGE,
      assigneeId: fixture.reviewerId,
      approvedBaseToken: fixture.initialMainToken,
    });
    const forbiddenRid = nextRid(fixture.prefix, "return-forbidden");
    const forbidden = await postAction(
      returnMrRoute,
      fixture,
      otherId,
      "return",
      authorAuth,
      forbiddenRid,
    );
    await expectRouteError(forbidden, 403, ERROR_CODES.forbidden, forbiddenRid);

    const outsiderRid = nextRid(fixture.prefix, "return-outsider");
    const outsider = await postAction(
      returnMrRoute,
      fixture,
      otherId,
      "return",
      outsiderAuth,
      outsiderRid,
    );
    await expectRouteError(outsider, 404, ERROR_CODES.not_found, outsiderRid);

    const noAssigneeId = `${fixture.prefix}-mr-no-assignee`;
    await seedMr(database().db, {
      id: noAssigneeId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_APPROVED_PENDING_MERGE,
      assigneeId: null,
    });
    const noAssigneeRid = nextRid(fixture.prefix, "return-no-assignee");
    const noAssignee = await postAction(
      returnMrRoute,
      fixture,
      noAssigneeId,
      "return",
      ownerAuth,
      noAssigneeRid,
    );
    await expectRouteError(noAssignee, 409, ERROR_CODES.invalid_transition, noAssigneeRid, {
      status: STATUS_APPROVED_PENDING_MERGE,
    });
  });

  it("协作者增删：成功与 403 / 404 / 409 / collaborator_invalid", async () => {
    const fixture = await seed("collaborators");
    const authorAuth = await authFor(runtime(), fixture.authorId);
    const ownerAuth = await authFor(runtime(), fixture.ownerId);
    const outsiderAuth = await authFor(runtime(), fixture.outsiderId);

    const mrId = `${fixture.prefix}-mr`;
    await seedMr(database().db, {
      id: mrId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_PENDING,
    });

    const addRid = nextRid(fixture.prefix, "collab-add");
    const added = await postCollaborator(fixture, mrId, authorAuth, fixture.peer1Id, addRid);
    expectSuccessHeaders(added, addRid);
    expect(added.status).toBe(200);
    const addedBody = await readJsonRecord(added);
    expectActionBody(addedBody, {
      projectId: fixture.projectId,
      status: STATUS_PENDING,
      roundNumber: 1,
      assigneeId: null,
    });
    expect(addedBody["collaborator_ids"]).toEqual([fixture.peer1Id]);
    expect(await collaboratorIds(database().db, mrId)).toEqual([fixture.peer1Id]);

    const ownerRemoveRid = nextRid(fixture.prefix, "collab-owner-remove");
    const ownerRemove = await deleteCollaborator(
      fixture,
      mrId,
      fixture.peer1Id,
      ownerAuth,
      ownerRemoveRid,
    );
    await expectRouteError(ownerRemove, 403, ERROR_CODES.forbidden, ownerRemoveRid);

    const removeRid = nextRid(fixture.prefix, "collab-remove");
    const removed = await deleteCollaborator(fixture, mrId, fixture.peer1Id, authorAuth, removeRid);
    expectSuccessHeaders(removed, removeRid);
    expect(removed.status).toBe(200);
    const removedBody = await readJsonRecord(removed);
    expectActionBody(removedBody, {
      projectId: fixture.projectId,
      status: STATUS_PENDING,
      roundNumber: 1,
      assigneeId: null,
    });
    expect(removedBody["collaborator_ids"]).toEqual([]);
    expect(await collaboratorIds(database().db, mrId)).toEqual([]);

    const ownerAddRid = nextRid(fixture.prefix, "collab-owner-add");
    const ownerAdd = await postCollaborator(fixture, mrId, ownerAuth, fixture.peer1Id, ownerAddRid);
    await expectRouteError(ownerAdd, 403, ERROR_CODES.forbidden, ownerAddRid);

    const ownerCandidateRid = nextRid(fixture.prefix, "collab-owner-candidate");
    const ownerCandidate = await postCollaborator(
      fixture,
      mrId,
      authorAuth,
      fixture.ownerId,
      ownerCandidateRid,
    );
    await expectRouteError(
      ownerCandidate,
      400,
      ERROR_CODES.collaborator_invalid,
      ownerCandidateRid,
    );

    const outsiderCandidateRid = nextRid(fixture.prefix, "collab-outsider-candidate");
    const outsiderCandidate = await postCollaborator(
      fixture,
      mrId,
      authorAuth,
      fixture.outsiderId,
      outsiderCandidateRid,
    );
    await expectRouteError(
      outsiderCandidate,
      400,
      ERROR_CODES.collaborator_invalid,
      outsiderCandidateRid,
    );

    const missingRemoveRid = nextRid(fixture.prefix, "collab-missing-remove");
    const missingRemove = await deleteCollaborator(
      fixture,
      mrId,
      fixture.peer2Id,
      authorAuth,
      missingRemoveRid,
    );
    await expectRouteError(missingRemove, 400, ERROR_CODES.collaborator_invalid, missingRemoveRid);

    const outsiderAddRid = nextRid(fixture.prefix, "collab-outsider-add");
    const outsiderAdd = await postCollaborator(
      fixture,
      mrId,
      outsiderAuth,
      fixture.peer1Id,
      outsiderAddRid,
    );
    await expectRouteError(outsiderAdd, 404, ERROR_CODES.not_found, outsiderAddRid);

    const outsiderRemoveRid = nextRid(fixture.prefix, "collab-outsider-remove");
    const outsiderRemove = await deleteCollaborator(
      fixture,
      mrId,
      fixture.peer1Id,
      outsiderAuth,
      outsiderRemoveRid,
    );
    await expectRouteError(outsiderRemove, 404, ERROR_CODES.not_found, outsiderRemoveRid);

    const closedId = `${fixture.prefix}-mr-closed`;
    await seedMr(database().db, {
      id: closedId,
      projectId: fixture.projectId,
      authorId: fixture.authorId,
      branchId: fixture.branchId,
      status: STATUS_CLOSED,
      assigneeId: fixture.reviewerId,
    });
    const terminalAddRid = nextRid(fixture.prefix, "collab-terminal-add");
    const terminalAdd = await postCollaborator(
      fixture,
      closedId,
      authorAuth,
      fixture.peer1Id,
      terminalAddRid,
    );
    await expectRouteError(terminalAdd, 409, ERROR_CODES.invalid_transition, terminalAddRid, {
      status: STATUS_CLOSED,
    });
  });
});
