import { createMr } from "@server/services/commands/mr";
import { listMergeRequests } from "@server/services";

import { parseListQuery, parseSlugParam } from "../../_lib/read-params";
import { requireProjectIdBySlug } from "../../_lib/read-project";
import { resolveRequestActor } from "../../_lib/read-session";
import { createParamApiRoute } from "../../_lib/route-with-params";
import { resolveOpId } from "../../../invitations/_lib/write-context";
import {
  actionViewOf,
  beginProjectWrite,
  readCreateMrBody,
  unwrapMrCommand,
} from "./_lib/mr-write-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ProjectParams {
  readonly slug: string;
}

export const GET = createParamApiRoute<ProjectParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  const query = parseListQuery(request);
  const actorId = await resolveRequestActor(request);
  const projectId = await requireProjectIdBySlug(slug);
  const result = await listMergeRequests(actorId, projectId, query);
  return { status: 200, body: result };
});

export const POST = createParamApiRoute<ProjectParams>(async (request, params) => {
  const written = await beginProjectWrite(request, params);
  const body = await readCreateMrBody(request);
  const opId = resolveOpId(request, "create-mr");
  const projectId = await requireProjectIdBySlug(written.slug);
  const result = await createMr(written.actorId, projectId, null, {
    branchId: body.branch_id,
    opId,
  });
  return { status: 200, body: actionViewOf(unwrapMrCommand(result)) };
});
