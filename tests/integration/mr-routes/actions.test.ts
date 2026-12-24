import { describe, expect, it } from "vitest";

import { ERROR_CODES } from "@server/http";

import { POST as rejectAssignmentRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/reject-assignment/route";

import {
  STATUS_APPROVED_SELF,
  STATUS_CLOSED,
  STATUS_IN_REVIEW,
  STATUS_PENDING,
  authFor,
  expectActionBody,
  expectRouteError,
  expectSuccessHeaders,
  mrRow,
  readJsonRecord,
  seedMr,
} from "./support";
import { probe, useActionsHarness } from "./actions-harness";

const suite = probe.available ? describe : describe.skip;

suite("MR 写路由：动作端点", () => {
  const { database, runtime, seed, nextRid, postCreate, postAction, postAssign } =
    useActionsHarness();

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
});
