import { opaqueIdSchema, parseMemberRemovalBody } from "@server/api";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { removeMember } from "@server/services/commands/membership";

import { assertNoQuery, parseSlugParam } from "../../../_lib/read-params";
import { requireProjectIdBySlug } from "../../../_lib/read-project";
import { createParamApiRoute } from "../../../_lib/route-with-params";
import {
  readOptionalJsonBody,
  resolveOpId,
  requireWriteActor,
} from "../../../../invitations/_lib/write-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RemoveMemberParams {
  readonly slug: string;
  readonly userId: string;
}

function transitionView(transition: {
  readonly mrId: string;
  readonly transition: string;
  readonly status: string;
  readonly closeReason: string | null;
  readonly roundNumber: number;
}) {
  return {
    mr_id: transition.mrId,
    transition: transition.transition,
    status: transition.status,
    close_reason: transition.closeReason,
    round_number: transition.roundNumber,
  };
}

export const DELETE = createParamApiRoute<RemoveMemberParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  const parsedUserId = opaqueIdSchema.safeParse(params.userId);
  if (!parsedUserId.success) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request, { cause: parsedUserId.error });
  }
  assertNoQuery(request);
  const actor = await requireWriteActor(request);
  const rawBody = await readOptionalJsonBody(request);
  if (rawBody !== undefined) {
    const parsedBody = parseMemberRemovalBody(rawBody);
    if (!parsedBody.ok || parsedBody.data.user_id !== parsedUserId.data) {
      throw new HttpBoundaryError(ERROR_CODES.invalid_request, {
        cause: parsedBody.ok ? { reason: "user_id-mismatch" } : { issues: parsedBody.issues },
      });
    }
  }
  const opId = resolveOpId(request, "remove-member");
  const projectId = await requireProjectIdBySlug(slug);
  const result = await removeMember(actor.userId, {
    projectId,
    targetUserId: parsedUserId.data,
    opId,
  });
  return {
    status: 200,
    body: {
      project_id: result.projectId,
      removed_user_id: result.removedUserId,
      archived: result.archived,
      replayed: result.replayed,
      permission_version: result.permissionVersion,
      transitions: result.transitions.map(transitionView),
    },
  };
});
