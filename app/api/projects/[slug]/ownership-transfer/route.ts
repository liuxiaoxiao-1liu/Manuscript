import { parseOwnershipTransferBody } from "@server/api";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { transferOwnership } from "@server/services/commands/membership";

import { readJsonBody } from "../../../_lib/json-body";
import { assertNoQuery, parseSlugParam } from "../../_lib/read-params";
import { requireProjectIdBySlug } from "../../_lib/read-project";
import { createParamApiRoute } from "../../_lib/route-with-params";
import { resolveOpId, requireWriteActor } from "../../../invitations/_lib/write-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ProjectParams {
  readonly slug: string;
}

export const POST = createParamApiRoute<ProjectParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  assertNoQuery(request);
  const actor = await requireWriteActor(request);
  const parsed = parseOwnershipTransferBody(await readJsonBody(request));
  if (!parsed.ok) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request, { cause: { issues: parsed.issues } });
  }
  const opId = resolveOpId(request, "transfer-ownership");
  const projectId = await requireProjectIdBySlug(slug);
  const result = await transferOwnership(actor.userId, {
    projectId,
    targetUserId: parsed.data.target_user_id,
    opId,
  });
  return {
    status: 200,
    body: {
      project_id: result.projectId,
      previous_owner_id: result.previousOwnerId,
      next_owner_id: result.nextOwnerId,
      replayed: result.replayed,
      permission_version: result.permissionVersion,
    },
  };
});
