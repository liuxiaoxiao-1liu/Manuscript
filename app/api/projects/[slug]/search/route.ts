import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { normalizeSearchQuery, searchProject, type ProjectSearchQuery } from "@server/services";

import { parseSlugParam } from "../../_lib/read-params";
import { requireProjectIdBySlug } from "../../_lib/read-project";
import { resolveRequestActor } from "../../_lib/read-session";
import { createParamApiRoute } from "../../_lib/route-with-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SEARCH_QUERY_KEYS = new Set(["q", "cursor", "snapshot_token", "page_size"]);

interface ProjectParams {
  readonly slug: string;
}

function invalidRequest(reason: string): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.invalid_request, { cause: { reason } });
}

/** 搜索端点只接受 q / cursor / snapshot_token / page_size；未知字段与重复键按形状错误拒绝（01 §8）。 */
function parseSearchQuery(request: Request): ProjectSearchQuery {
  const url = new URL(request.url);
  const query: { q?: string; cursor?: string; snapshot_token?: string; page_size?: string } = {};
  const seen = new Set<string>();
  for (const [key, value] of url.searchParams) {
    if (!SEARCH_QUERY_KEYS.has(key)) {
      throw invalidRequest("unknown-query");
    }
    if (seen.has(key)) {
      throw invalidRequest("duplicate-query");
    }
    seen.add(key);
    if (key === "q") {
      query.q = value;
    } else if (key === "cursor") {
      query.cursor = value;
    } else if (key === "snapshot_token") {
      query.snapshot_token = value;
    } else {
      query.page_size = value;
    }
  }
  if (query.q === undefined) {
    throw invalidRequest("q-missing");
  }
  // q 的长度约束属查询参数校验，先于可见性裁决返回 400（01 §8 校验先后顺序）。
  normalizeSearchQuery(query.q);
  return query;
}

export const GET = createParamApiRoute<ProjectParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  const query = parseSearchQuery(request);
  const actorId = await resolveRequestActor(request);
  const projectId = await requireProjectIdBySlug(slug);
  const result = await searchProject(actorId, projectId, query);
  return { status: 200, body: result };
});
