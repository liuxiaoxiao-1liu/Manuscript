/**
 * 只读路由的参数形状校验（01 §8：查询参数非法归 invalid_request）。
 *
 * 语义校验（页大小上下限、游标或 snapshot_token 签名）留在服务层，
 * 路由层只挡「形状不对」的输入，避免与 server/services 的第二份口径冲突。
 */
import { opaqueIdSchema } from "@server/api";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import type { PageQuery } from "@server/services";

const MAX_SLUG_LENGTH = 128;
const SLUG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const LIST_QUERY_KEYS = new Set(["cursor", "snapshot_token", "page_size"]);

function invalidRequest(reason: string): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.invalid_request, { cause: { reason } });
}

export function parseSlugParam(raw: string | undefined): string {
  if (
    typeof raw !== "string" ||
    raw.length === 0 ||
    raw.length > MAX_SLUG_LENGTH ||
    !SLUG_PATTERN.test(raw)
  ) {
    throw invalidRequest("slug");
  }
  return raw;
}

export function parseMrIdParam(raw: string | undefined): string {
  const parsed = opaqueIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw invalidRequest("mr-id");
  }
  return parsed.data;
}

/** 列表端点只接受 cursor / snapshot_token / page_size；未知字段与重复键都按形状错误拒绝。 */
export function parseListQuery(request: Request): PageQuery {
  const url = new URL(request.url);
  const query: { cursor?: string; snapshot_token?: string; page_size?: string } = {};
  const seen = new Set<string>();
  for (const [key, value] of url.searchParams) {
    if (!LIST_QUERY_KEYS.has(key)) {
      throw invalidRequest("unknown-query");
    }
    if (seen.has(key)) {
      throw invalidRequest("duplicate-query");
    }
    seen.add(key);
    if (key === "cursor") {
      query.cursor = value;
    } else if (key === "snapshot_token") {
      query.snapshot_token = value;
    } else {
      query.page_size = value;
    }
  }
  return query;
}

/** 非列表端点不接受查询参数，任何键都按未知字段拒绝（01 §8）。 */
export function assertNoQuery(request: Request): void {
  const url = new URL(request.url);
  if (Array.from(url.searchParams.keys()).length > 0) {
    throw invalidRequest("unknown-query");
  }
}
