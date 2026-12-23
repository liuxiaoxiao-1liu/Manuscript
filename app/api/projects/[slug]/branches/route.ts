import { parseCreateBranchBody } from "@server/api";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { listBranches } from "@server/services";
import { createBranch } from "@server/services/commands/branches";

import { readJsonBody } from "../../../_lib/json-body";
import { requireWriteActor } from "../../../invitations/_lib/write-context";
import { assertNoQuery, parseListQuery, parseSlugParam } from "../../_lib/read-params";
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
  const query = parseListQuery(request);
  const actorId = await resolveRequestActor(request);
  const projectId = await requireProjectIdBySlug(slug);
  const result = await listBranches(actorId, projectId, query);
  return { status: 200, body: result };
});

export const POST = createParamApiRoute<ProjectParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  assertNoQuery(request);
  const actor = await requireWriteActor(request);
  const rawBody = await readJsonBody(request);
  const parsed = parseCreateBranchBody(rawBody);
  if (!parsed.ok) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request, { cause: { issues: parsed.issues } });
  }
  const projectId = await requireProjectIdBySlug(slug);
  const result = await createBranch(actor.userId, {
    projectId,
    name: parsed.data.name,
  });
  return { status: 200, body: result };
});
