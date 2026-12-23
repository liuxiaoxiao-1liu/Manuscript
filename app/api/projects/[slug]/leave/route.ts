import { leaveProject } from "@server/services/commands/membership";

import { assertNoQuery, parseSlugParam } from "../../_lib/read-params";
import { requireProjectIdBySlug } from "../../_lib/read-project";
import { createParamApiRoute } from "../../_lib/route-with-params";
import { resolveOpId, requireWriteActor } from "../../../invitations/_lib/write-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ProjectParams {
  readonly slug: string;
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

export const POST = createParamApiRoute<ProjectParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  assertNoQuery(request);
  const actor = await requireWriteActor(request);
  const opId = resolveOpId(request, "leave-project");
  const projectId = await requireProjectIdBySlug(slug);
  const result = await leaveProject(actor.userId, { projectId, opId });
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
