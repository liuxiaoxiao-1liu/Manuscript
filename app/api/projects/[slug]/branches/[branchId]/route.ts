import { getBranchDetail } from "@server/services";

import { assertNoQuery, parseSlugParam } from "../../../_lib/read-params";
import { requireProjectIdBySlug } from "../../../_lib/read-project";
import { resolveRequestActor } from "../../../_lib/read-session";
import { createParamApiRoute } from "../../../_lib/route-with-params";
import { parseBranchIdParam } from "../_lib/branch-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface BranchParams {
  readonly slug: string;
  readonly branchId: string;
}

export const GET = createParamApiRoute<BranchParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  const branchId = parseBranchIdParam(params.branchId);
  assertNoQuery(request);
  const actorId = await resolveRequestActor(request);
  const projectId = await requireProjectIdBySlug(slug);
  const detail = await getBranchDetail(actorId, projectId, branchId);
  return { status: 200, body: detail };
});
