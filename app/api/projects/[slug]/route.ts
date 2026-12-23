import { parseUpdateProjectBody } from "@server/api";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { getProjectOverview } from "@server/services";
import { updateProject } from "@server/services/commands/projects";

import { readJsonBody } from "../../_lib/json-body";
import { requireWriteActor } from "../../invitations/_lib/write-context";
import { assertNoQuery, parseSlugParam } from "../_lib/read-params";
import { requireProjectIdBySlug } from "../_lib/read-project";
import { resolveRequestActor } from "../_lib/read-session";
import { createParamApiRoute } from "../_lib/route-with-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ProjectParams {
  readonly slug: string;
}

export const GET = createParamApiRoute<ProjectParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  assertNoQuery(request);
  const actorId = await resolveRequestActor(request);
  const overview = await getProjectOverview(actorId, slug);
  return { status: 200, body: overview };
});

export const PATCH = createParamApiRoute<ProjectParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  assertNoQuery(request);
  const actor = await requireWriteActor(request);
  const parsed = parseUpdateProjectBody(await readJsonBody(request));
  if (!parsed.ok) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request, { cause: { issues: parsed.issues } });
  }
  const projectId = await requireProjectIdBySlug(slug);
  const updated = await updateProject(actor.userId, projectId, parsed.data);
  return { status: 200, body: updated };
});
