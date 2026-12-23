import { parseCreateProjectBody } from "@server/api";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { createProject } from "@server/services/commands/projects";

import { readJsonBody } from "../_lib/json-body";
import { createApiRoute } from "../_lib/route-handler";
import { requireWriteActor } from "../invitations/_lib/write-context";
import { assertNoQuery } from "./_lib/read-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = createApiRoute(async ({ request }) => {
  assertNoQuery(request);
  const actor = await requireWriteActor(request);
  const rawBody = await readJsonBody(request);
  const parsed = parseCreateProjectBody(rawBody);
  if (!parsed.ok) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request, { cause: { issues: parsed.issues } });
  }
  const result = await createProject(actor.userId, {
    slug: parsed.data.slug,
    name: parsed.data.name,
    ...(parsed.data.intro === undefined ? {} : { intro: parsed.data.intro }),
  });
  return { status: 200, body: result };
});
