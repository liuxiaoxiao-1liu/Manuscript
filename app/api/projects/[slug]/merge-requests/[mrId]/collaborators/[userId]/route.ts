import { removeCollaborator } from "@server/services/commands/mr";

import { requireProjectIdBySlug } from "../../../../../_lib/read-project";
import { createParamApiRoute } from "../../../../../_lib/route-with-params";
import { resolveOpId } from "../../../../../../invitations/_lib/write-context";
import {
  actionViewOf,
  assertOptionalCollaboratorBody,
  beginMrWrite,
  parseUserIdParam,
  unwrapMrCommand,
} from "../../../_lib/mr-write-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface CollaboratorParams {
  readonly slug: string;
  readonly mrId: string;
  readonly userId: string;
}

export const DELETE = createParamApiRoute<CollaboratorParams>(async (request, params) => {
  const written = await beginMrWrite(request, { slug: params.slug, mrId: params.mrId });
  const userId = parseUserIdParam(params.userId);
  await assertOptionalCollaboratorBody(request, userId);
  const opId = resolveOpId(request, "remove-collaborator");
  const projectId = await requireProjectIdBySlug(written.slug);
  const result = await removeCollaborator(written.actorId, projectId, written.mrId, {
    targetUserId: userId,
    opId,
  });
  return { status: 200, body: actionViewOf(unwrapMrCommand(result)) };
});
