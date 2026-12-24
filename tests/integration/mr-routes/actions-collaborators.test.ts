import { describe, expect, it } from "vitest";

import { ERROR_CODES } from "@server/http";

import { POST as returnMrRoute } from "../../../app/api/projects/[slug]/merge-requests/[mrId]/return/route";

import {
  STATUS_APPROVED_PENDING_MERGE,
  STATUS_CLOSED,
  STATUS_IN_REVIEW,
  STATUS_PENDING,
  authFor,
  collaboratorIds,
  expectActionBody,
  expectRouteError,
  expectSuccessHeaders,
  readJsonRecord,
  seedMr,
} from "./support";
import { probe, useActionsHarness } from "./actions-harness";

const suite = probe.available ? describe : describe.skip;

suite("MR 写路由：动作端点", () => {
  const { database, runtime, seed, nextRid, postAction, postCollaborator, deleteCollaborator } =
    useActionsHarness();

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
