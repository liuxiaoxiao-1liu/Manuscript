import { mergeMr } from "@server/services/commands/mr";

import { requireProjectIdBySlug } from "../../../../_lib/read-project";
import { createParamApiRoute } from "../../../../_lib/route-with-params";
import { resolveOpId } from "../../../../../invitations/_lib/write-context";
import {
  beginMrWrite,
  mergeViewOf,
  readMergeMrBody,
  unwrapMergeResult,
} from "../../_lib/mr-write-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface MrParams {
  readonly slug: string;
  readonly mrId: string;
}

export const POST = createParamApiRoute<MrParams>(async (request, params) => {
  const written = await beginMrWrite(request, params);
  const body = await readMergeMrBody(request);
  const opId = resolveOpId(request, "merge-mr");
  const projectId = await requireProjectIdBySlug(written.slug);
  const result = await mergeMr(written.actorId, projectId, written.mrId, {
    expectedMainRevisionToken: body.expected_main_revision_token,
    clientRequestId: body.client_request_id,
    opId,
  });
  return { status: 200, body: mergeViewOf(unwrapMergeResult(result)) };
});
