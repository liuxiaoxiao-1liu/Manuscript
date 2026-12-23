import { rejectAssignment } from "@server/services/commands/mr";

import { requireProjectIdBySlug } from "../../../../_lib/read-project";
import { createParamApiRoute } from "../../../../_lib/route-with-params";
import { resolveOpId } from "../../../../../invitations/_lib/write-context";
import {
  actionViewOf,
  beginMrWrite,
  readEmptyActionBody,
  unwrapMrCommand,
} from "../../_lib/mr-write-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface MrParams {
  readonly slug: string;
  readonly mrId: string;
}

export const POST = createParamApiRoute<MrParams>(async (request, params) => {
  const written = await beginMrWrite(request, params);
  await readEmptyActionBody(request);
  const opId = resolveOpId(request, "reject-assignment");
  const projectId = await requireProjectIdBySlug(written.slug);
  const result = await rejectAssignment(written.actorId, projectId, written.mrId, { opId });
  return { status: 200, body: actionViewOf(unwrapMrCommand(result)) };
});
