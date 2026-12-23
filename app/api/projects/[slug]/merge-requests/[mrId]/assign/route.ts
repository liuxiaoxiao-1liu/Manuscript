import { assignMr, reassignMr } from "@server/services/commands/mr";
import type { MrCommandResult } from "@server/services/commands/mr";
import { ERROR_CODES } from "@server/http";

import { requireProjectIdBySlug } from "../../../../_lib/read-project";
import { createParamApiRoute } from "../../../../_lib/route-with-params";
import { resolveOpId } from "../../../../../invitations/_lib/write-context";
import {
  actionViewOf,
  beginMrWrite,
  readAssignMrBody,
  unwrapMrCommand,
} from "../../_lib/mr-write-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface AssignParams {
  readonly slug: string;
  readonly mrId: string;
}

export const POST = createParamApiRoute<AssignParams>(async (request, params) => {
  const written = await beginMrWrite(request, params);
  const body = await readAssignMrBody(request);
  const opId = resolveOpId(request, "assign-mr");
  const projectId = await requireProjectIdBySlug(written.slug);
  const outcome = await assignMr(written.actorId, projectId, written.mrId, {
    assigneeCandidateId: body.assignee_id,
    opId,
  });
  // 02 §3 T3 / T15 共用委派端点：待指派走指派，其余状态按改派守卫判定，避免路由层读 MR 状态。
  if (!outcome.ok && outcome.code === ERROR_CODES.invalid_transition) {
    const reassigned: MrCommandResult = await reassignMr(written.actorId, projectId, written.mrId, {
      assigneeCandidateId: body.assignee_id,
      opId,
    });
    return { status: 200, body: actionViewOf(unwrapMrCommand(reassigned)) };
  }
  return { status: 200, body: actionViewOf(unwrapMrCommand(outcome)) };
});
