/**
 * 列表查询的统一入口：页大小、游标、`snapshot_token`（02 §10、03 §5）。
 *
 * 规则落点：
 * - `page_size` 缺省 20、上限 100；超过上限 `page_size_exceeded`，非整数或 < 1 `invalid_request`
 *   （`parsePageSize` 已按 02 §10 实现，本层只做类型归一）。
 * - 游标签名不符或结构非法 `invalid_cursor`（由 `createCursorCodec` 保证）。
 * - 翻页必须携带首次响应下发的 `snapshot_token`，缺带按 `invalid_cursor` 拒绝：
 *   没有它就无法证明这次翻页属于同一可见集合（03 §5）。
 */
import { DEFAULT_PAGE_SIZE } from "@server/api";
import {
  ERROR_CODES,
  HttpBoundaryError,
  createCursorCodec,
  parsePageSize,
  type CursorPayload,
} from "@server/http";

import { createSnapshotTokenCodec } from "./snapshot-token";

export interface PageQuery {
  readonly cursor?: string | null;
  readonly snapshot_token?: string | null;
  readonly page_size?: string | number | null;
}

export interface ResolvedPageQuery {
  readonly pageSize: number;
  readonly cursor: CursorPayload | null;
  /** 首次请求时新签发，翻页时为校验通过的原令牌。 */
  readonly snapshotToken: string;
}

export interface PageContext {
  readonly scope: string;
  readonly userId: string;
  readonly secret: string;
  readonly now: Date;
}

function invalidCursor(reason: string): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.invalid_cursor, { cause: { reason } });
}

export function normalizePageSize(raw: string | number | null | undefined): number {
  if (raw === null || raw === undefined) {
    return parsePageSize(null, DEFAULT_PAGE_SIZE);
  }
  if (typeof raw === "number") {
    if (!Number.isInteger(raw)) {
      throw new HttpBoundaryError(ERROR_CODES.invalid_request, {
        cause: { reason: "not-integer", pageSize: raw },
      });
    }
    return parsePageSize(String(raw), DEFAULT_PAGE_SIZE);
  }
  if (typeof raw !== "string") {
    // 入参契约要求 page_size 是字符串或数字，其他类型一律按字段不合法处理（01 §8）。
    throw new HttpBoundaryError(ERROR_CODES.invalid_request, {
      cause: { reason: "type", pageSize: typeof raw },
    });
  }
  return parsePageSize(raw, DEFAULT_PAGE_SIZE);
}

function isBlank(value: string | null | undefined): boolean {
  return value === null || value === undefined || value.trim() === "";
}

export function resolvePageQuery(query: PageQuery, context: PageContext): ResolvedPageQuery {
  const pageSize = normalizePageSize(query.page_size);
  const snapshotCodec = createSnapshotTokenCodec(context.secret);
  const cursorCodec = createCursorCodec(context.secret);

  const hasCursor = !isBlank(query.cursor);
  const hasSnapshot = !isBlank(query.snapshot_token);
  if (hasCursor && !hasSnapshot) {
    throw invalidCursor("snapshot-missing");
  }

  const snapshotToken = hasSnapshot
    ? (() => {
        snapshotCodec.verify(
          query.snapshot_token as string,
          { scope: context.scope, userId: context.userId },
          context.now,
        );
        return query.snapshot_token as string;
      })()
    : snapshotCodec.issue(context.scope, context.userId, context.now);

  const cursor = hasCursor ? cursorCodec.decode(query.cursor as string) : null;
  return { pageSize, cursor, snapshotToken };
}

/** 游标 sort_key 的类型由列表决定（MR / 通知用微秒精度 ISO 串）。 */
export function requireStringSortKey(cursor: CursorPayload): string {
  if (typeof cursor.sortKey !== "string" || cursor.sortKey === "") {
    throw invalidCursor("sort-key-type");
  }
  return cursor.sortKey;
}
