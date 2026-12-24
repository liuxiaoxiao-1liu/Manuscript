import { describe, expect, it } from "vitest";

import { ERROR_CODES } from "@server/http";

import { POST as closeMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/close/route";
import { POST as withdrawMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/withdraw/route";
import { POST as unassignMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/unassign/route";

import {
  STATUS_APPROVED_SELF,
  STATUS_CLOSED,
  STATUS_IN_REVIEW,
  STATUS_PENDING,
  authFor,
  expectActionBody,
  expectRouteError,
  expectSuccessHeaders,
  readJsonRecord,
  seedMr,
} from "./support";
import { probe, useActionsHarness } from "./actions-harness";

const suite = probe.available ? describe : describe.skip;

suite("MR 写路由：动作端点", () => {
  const { database, runtime, seed, nextRid, postAction } = useActionsHarness();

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
});
