import { opaqueIdSchema, parseThreadStatusBody } from "@server/api";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { setThreadStatus } from "@server/services";

import { readJsonBody } from "../../../../../../_lib/json-body";
import { requireWriteActor } from "../../../../../../invitations/_lib/write-context";
import { assertNoQuery, parseMrIdParam, parseSlugParam } from "../../../../../_lib/read-params";
import { requireProjectIdBySlug } from "../../../../../_lib/read-project";
import { createParamApiRoute } from "../../../../../_lib/route-with-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ThreadParams {
  readonly slug: string;
  readonly mrId: string;
  readonly threadId: string;
}

function invalidRequest(cause: unknown): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.invalid_request, { cause });
}

function parseThreadIdParam(raw: string | undefined): string {
  const parsed = opaqueIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw invalidRequest(parsed.error);
  }
  return parsed.data;
}

// 写入口顺序按 01 §8：路径形状 → 登录与 CSRF → 请求体形状 → 项目可见性 → 业务守卫。
export const PATCH = createParamApiRoute<ThreadParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  const mrId = parseMrIdParam(params.mrId);
  const threadId = parseThreadIdParam(params.threadId);
  assertNoQuery(request);
  const actor = await requireWriteActor(request);
  const parsed = parseThreadStatusBody(await readJsonBody(request));
  if (!parsed.ok) {
    throw invalidRequest({ issues: parsed.issues });
  }
  const projectId = await requireProjectIdBySlug(slug);
  const result = await setThreadStatus(actor.userId, projectId, mrId, threadId, parsed.data.status);
  return { status: 200, body: result };
});
