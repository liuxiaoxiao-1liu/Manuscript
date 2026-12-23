import { CACHE_CONTROL_HEADER, publicPageHeaders, publicPageStatus } from "@server/http";
import { getPublicProject } from "@server/services";

import { assertNoQuery, parseSlugParam } from "../../../projects/_lib/read-params";
import { createParamApiRoute } from "../../../projects/_lib/route-with-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ProjectParams {
  readonly slug: string;
}

export const GET = createParamApiRoute<ProjectParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  assertNoQuery(request);
  const page = await getPublicProject(slug);
  const headers = publicPageHeaders(page.revision_token);
  // 公开页与权限数据缓存语义不同（02 §10、ADR 0001），显式覆盖包装默认的 no-store。
  const cacheControl = headers[CACHE_CONTROL_HEADER];
  const status = publicPageStatus(request.headers.get("If-None-Match"), page.revision_token);
  if (status === 304) {
    return { status: 304, headers, ...(cacheControl === undefined ? {} : { cacheControl }) };
  }
  return {
    status: 200,
    body: page,
    headers,
    ...(cacheControl === undefined ? {} : { cacheControl }),
  };
});
