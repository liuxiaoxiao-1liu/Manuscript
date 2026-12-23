import { notVisible } from "@server/http";

import { assertNoQuery, parseMrIdParam, parseSlugParam } from "../../../../_lib/read-params";
import { requireProjectIdBySlug } from "../../../../_lib/read-project";
import { resolveRequestActor } from "../../../../_lib/read-session";
import { createParamApiRoute } from "../../../../_lib/route-with-params";
import { loadConflictPanel } from "./_lib/conflict-entry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ConflictPanelParams {
  readonly slug: string;
  readonly mrId: string;
}

export const GET = createParamApiRoute<ConflictPanelParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  const mrId = parseMrIdParam(params.mrId);
  assertNoQuery(request);
  const actorId = await resolveRequestActor(request);
  // 为什么直接 404：01 §5 冲突面板对未登录不可见，且 01 §8 要求与「不存在」同形。
  if (actorId === null) {
    throw notVisible();
  }
  const projectId = await requireProjectIdBySlug(slug);
  const panel = await loadConflictPanel(actorId, projectId, mrId);
  return { status: 200, body: panel };
});
