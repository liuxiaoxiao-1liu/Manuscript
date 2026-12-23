import { parseBranchCommitBody } from "@server/api";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { commitBranch } from "@server/services/commands/branches";

import { readJsonBody } from "../../../../../_lib/json-body";
import { requireWriteActor } from "../../../../../invitations/_lib/write-context";
import { assertNoQuery, parseSlugParam } from "../../../../_lib/read-params";
import { requireProjectIdBySlug } from "../../../../_lib/read-project";
import { createParamApiRoute } from "../../../../_lib/route-with-params";
import { parseBranchIdParam } from "../../_lib/branch-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface BranchCommitParams {
  readonly slug: string;
  readonly branchId: string;
}

export const POST = createParamApiRoute<BranchCommitParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  const branchId = parseBranchIdParam(params.branchId);
  assertNoQuery(request);
  const actor = await requireWriteActor(request);
  const rawBody = await readJsonBody(request);
  const parsed = parseBranchCommitBody(rawBody);
  if (!parsed.ok) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request, { cause: { issues: parsed.issues } });
  }
  const projectId = await requireProjectIdBySlug(slug);
  const result = await commitBranch(actor.userId, {
    projectId,
    branchId,
    paragraphs: parsed.data.paragraphs.map((item) => ({
      paragraph_id: item.paragraph_id,
      content: item.content,
    })),
  });
  return { status: 200, body: result };
});
