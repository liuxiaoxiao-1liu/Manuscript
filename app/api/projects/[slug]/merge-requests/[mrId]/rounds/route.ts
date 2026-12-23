import { getMrRounds } from "@server/services";

import { assertNoQuery, parseMrIdParam, parseSlugParam } from "../../../../_lib/read-params";
import { requireProjectIdBySlug } from "../../../../_lib/read-project";
import { resolveRequestActor } from "../../../../_lib/read-session";
import { createParamApiRoute } from "../../../../_lib/route-with-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface MergeRequestParams {
  readonly slug: string;
  readonly mrId: string;
}

export const GET = createParamApiRoute<MergeRequestParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  const mrId = parseMrIdParam(params.mrId);
  assertNoQuery(request);
  const actorId = await resolveRequestActor(request);
  const projectId = await requireProjectIdBySlug(slug);
  const result = await getMrRounds(actorId, projectId, mrId);
  return { status: 200, body: result };
});
