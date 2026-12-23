import { listActiveMembers } from "@server/services";

import { assertNoQuery, parseSlugParam } from "../../_lib/read-params";
import { requireProjectIdBySlug } from "../../_lib/read-project";
import { resolveRequestActor } from "../../_lib/read-session";
import { createParamApiRoute } from "../../_lib/route-with-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ProjectParams {
  readonly slug: string;
}

export const GET = createParamApiRoute<ProjectParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  assertNoQuery(request);
  const actorId = await resolveRequestActor(request);
  const projectId = await requireProjectIdBySlug(slug);
  const result = await listActiveMembers(actorId, projectId);
  return { status: 200, body: result };
});
