import {
  parseCommentsListQuery,
  parseCreateCommentBody,
  type CommentsListQuery,
} from "@server/api";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { createComment, listComments, type CommentListQuery } from "@server/services";

import { readJsonBody } from "../../../../../_lib/json-body";
import { parseMrIdParam, parseSlugParam } from "../../../../_lib/read-params";
import { requireProjectIdBySlug } from "../../../../_lib/read-project";
import { resolveRequestActor } from "../../../../_lib/read-session";
import { createParamApiRoute } from "../../../../_lib/route-with-params";
import { beginMrWrite } from "../../_lib/mr-write-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface CommentParams {
  readonly slug: string;
  readonly mrId: string;
}

function invalidRequest(cause: unknown): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.invalid_request, { cause });
}

// 查询串先做形状校验（01 §8）：未知键、重复键、scope 枚举非法都归 invalid_request。
function parseCommentsQuery(request: Request): CommentsListQuery {
  const url = new URL(request.url);
  const raw: Record<string, string> = {};
  const seen = new Set<string>();
  for (const [key, value] of url.searchParams) {
    if (seen.has(key)) {
      throw invalidRequest({ reason: "duplicate-query" });
    }
    seen.add(key);
    raw[key] = value;
  }
  const parsed = parseCommentsListQuery(raw);
  if (!parsed.ok) {
    throw invalidRequest({ issues: parsed.issues });
  }
  return parsed.data;
}

function listInputOf(query: CommentsListQuery): CommentListQuery {
  return {
    ...(query.scope === undefined ? {} : { scope: query.scope }),
    ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
    ...(query.snapshot_token === undefined ? {} : { snapshot_token: query.snapshot_token }),
    ...(query.page_size === undefined ? {} : { page_size: query.page_size }),
  };
}

export const GET = createParamApiRoute<CommentParams>(async (request, params) => {
  const slug = parseSlugParam(params.slug);
  const mrId = parseMrIdParam(params.mrId);
  const query = parseCommentsQuery(request);
  const actorId = await resolveRequestActor(request);
  const projectId = await requireProjectIdBySlug(slug);
  const result = await listComments(actorId, projectId, mrId, listInputOf(query));
  return { status: 200, body: result };
});

export const POST = createParamApiRoute<CommentParams>(async (request, params) => {
  const written = await beginMrWrite(request, params);
  const parsed = parseCreateCommentBody(await readJsonBody(request));
  if (!parsed.ok) {
    throw invalidRequest({ issues: parsed.issues });
  }
  const projectId = await requireProjectIdBySlug(written.slug);
  const result = await createComment(written.actorId, projectId, written.mrId, {
    body: parsed.data.body,
    ...(parsed.data.paragraph_id === undefined ? {} : { paragraphId: parsed.data.paragraph_id }),
    ...(parsed.data.thread_id === undefined ? {} : { threadId: parsed.data.thread_id }),
  });
  return { status: 200, body: result };
});
