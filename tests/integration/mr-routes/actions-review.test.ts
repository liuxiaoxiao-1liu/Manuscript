import { describe, expect, it } from "vitest";

import { ERROR_CODES } from "@server/http";

import { POST as requestChangesRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/request-changes/route";
import { POST as resubmitMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/resubmit/route";
import { POST as approveMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/approve/route";
import { POST as resolveConflictRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/resolve-conflict/route";

import {
  STATUS_APPROVED_CONFLICTED,
  STATUS_APPROVED_PENDING_MERGE,
  STATUS_AWAITING_AUTHOR,
  STATUS_IN_REVIEW,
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
});
