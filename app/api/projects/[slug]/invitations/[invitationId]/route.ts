import { opaqueIdSchema } from "@server/api";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { revokeInvitation } from "@server/services/commands/membership";

import { assertNoQuery, parseSlugParam } from "../../../_lib/read-params";
import { requireProjectIdBySlug } from "../../../_lib/read-project";
import { createParamApiRoute } from "../../../_lib/route-with-params";
import { resolveOpId, requireWriteActor } from "../../../../invitations/_lib/write-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RevokeInvitationParams {
  readonly slug: string;
  readonly invitationId: string;
}

export const DELETE = createParamApiRoute<RevokeInvitationParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  const parsedId = opaqueIdSchema.safeParse(params.invitationId);
  if (!parsedId.success) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request, { cause: parsedId.error });
  }
  assertNoQuery(request);
  const actor = await requireWriteActor(request);
  const opId = resolveOpId(request, "revoke-invitation");
  const projectId = await requireProjectIdBySlug(slug);
  const result = await revokeInvitation(actor.userId, {
    projectId,
    invitationId: parsedId.data,
    opId,
  });
  return {
    status: 200,
    body: {
      invitation_id: result.invitationId,
      revoked: result.revoked,
      replayed: result.replayed,
    },
  };
});
