import { createHmac, timingSafeEqual } from "node:crypto";
import { ERROR_CODES, HttpBoundaryError } from "./errors";

export const PAGE_SIZE_MIN = 1;
/** 02 §10：页大小上限 100，超出返 400 `page_size_exceeded`。 */
export const PAGE_SIZE_MAX = 100;

export const MIN_CURSOR_SECRET_LENGTH = 32;
const MAX_CURSOR_LENGTH = 512;
const MAX_CURSOR_ID_LENGTH = 256;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const DECIMAL_PATTERN = /^[0-9]+$/;

export interface CursorPayload {
  sortKey: string | number;
  id: string;
}

export interface CursorCodec {
  encode(payload: CursorPayload): string;
  decode(cursor: string): CursorPayload;
}

export interface ListEnvelope<T> {
  items: T[];
  total: number;
  next_cursor: string | null;
  snapshot_token: string;
}

export interface ListEnvelopeInput<T> {
  items: readonly T[];
  total: number;
  nextCursor?: string | null;
  snapshotToken: string;
}

function invalidCursor(reason: string, cause?: unknown): HttpBoundaryError {
  const options = cause === undefined ? {} : { cause: { reason, cause } };
  return new HttpBoundaryError(ERROR_CODES.invalid_cursor, options);
}

function decodeBase64Url(segment: string): Buffer {
  if (!BASE64URL_PATTERN.test(segment)) {
    throw invalidCursor("charset");
  }
  const buffer = Buffer.from(segment, "base64url");
  // Node 的 base64 解码是宽松的：补位与非规范尾位会被静默接受，
  // 只有重新编码后逐字比对，才能把「看起来能解但要拒绝」的串挡住。
  if (buffer.toString("base64url") !== segment) {
    throw invalidCursor("non-canonical");
  }
  return buffer;
}

function verifySignature(body: Buffer, provided: string, sign: (body: Buffer) => string): void {
  if (!BASE64URL_PATTERN.test(provided)) {
    throw invalidCursor("signature-charset");
  }
  const expected = Buffer.from(sign(body), "utf8");
  const actual = Buffer.from(provided, "utf8");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw invalidCursor("signature-mismatch");
  }
}

function isSortKey(value: unknown): value is string | number {
  if (typeof value === "string") {
    return value !== "";
  }
  return typeof value === "number" && Number.isFinite(value);
}

function assertEncodable(payload: CursorPayload): void {
  if (payload === null || typeof payload !== "object") {
    throw new TypeError("游标载荷必须是对象");
  }
  if (!isSortKey(payload.sortKey)) {
    throw new TypeError("sortKey 必须是有限数字或非空字符串");
  }
  if (
    typeof payload.id !== "string" ||
    payload.id === "" ||
    payload.id.length > MAX_CURSOR_ID_LENGTH
  ) {
    throw new TypeError("游标 id 必须是非空字符串且不超过 256 字符");
  }
}

function parseCursorJson(text: string): CursorPayload {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw invalidCursor("json", cause);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalidCursor("shape", value);
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.length !== 2 || keys[0] !== "i" || keys[1] !== "k") {
    throw invalidCursor("keys", keys);
  }
  const sortKey = record.k;
  const id = record.i;
  if (!isSortKey(sortKey)) {
    throw invalidCursor("sort_key", sortKey);
  }
  if (typeof id !== "string" || id === "" || id.length > MAX_CURSOR_ID_LENGTH) {
    throw invalidCursor("id", id);
  }
  return { sortKey, id };
}

/**
 * 02 §10 的 `(sort_key, id)` 复合游标：对客户端不透明，只能原样回传。
 * 载荷只放排序键与 id，调用方负责不把被禁 ID 放进受限视图的游标（02 §9）。
 */
export function createCursorCodec(secret: string): CursorCodec {
  if (typeof secret !== "string" || secret.length < MIN_CURSOR_SECRET_LENGTH) {
    throw new RangeError(`游标签名密钥至少 ${MIN_CURSOR_SECRET_LENGTH} 个字符`);
  }

  function sign(body: Buffer): string {
    return createHmac("sha256", secret).update(body).digest("base64url");
  }

  function encode(payload: CursorPayload): string {
    assertEncodable(payload);
    const body = Buffer.from(JSON.stringify({ k: payload.sortKey, i: payload.id }), "utf8");
    return `${body.toString("base64url")}.${sign(body)}`;
  }

  function decode(cursor: string): CursorPayload {
    if (typeof cursor !== "string" || cursor === "" || cursor.length > MAX_CURSOR_LENGTH) {
      throw invalidCursor("length");
    }
    const segments = cursor.split(".");
    const [bodySegment, signatureSegment] = segments;
    if (segments.length !== 2 || bodySegment === undefined || signatureSegment === undefined) {
      throw invalidCursor("segments", segments.length);
    }
    const body = decodeBase64Url(bodySegment);
    verifySignature(body, signatureSegment, sign);
    return parseCursorJson(body.toString("utf8"));
  }

  return { encode, decode };
}

/**
 * 02 §10：缺省 20、上限 100；非整数或 < 1 归 invalid_request，超过 100 归 page_size_exceeded。
 */
export function parsePageSize(raw: string | null | undefined, defaultSize: number): number {
  if (
    !Number.isInteger(defaultSize) ||
    defaultSize < PAGE_SIZE_MIN ||
    defaultSize > PAGE_SIZE_MAX
  ) {
    throw new RangeError(`默认页大小必须在 ${PAGE_SIZE_MIN}–${PAGE_SIZE_MAX} 之间`);
  }
  if (raw === null || raw === undefined || raw.trim() === "") {
    return defaultSize;
  }
  const value = raw.trim();
  if (!DECIMAL_PATTERN.test(value)) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request, {
      cause: { reason: "not-integer" },
    });
  }
  const size = Number(value);
  if (size < PAGE_SIZE_MIN) {
    throw new HttpBoundaryError(ERROR_CODES.invalid_request, {
      cause: { reason: "out-of-range", size },
    });
  }
  if (size > PAGE_SIZE_MAX) {
    throw new HttpBoundaryError(ERROR_CODES.page_size_exceeded, {
      cause: { reason: "out-of-range", size },
    });
  }
  return size;
}

/**
 * 01 §7 列表信封：`items` / `total` / `next_cursor` / `snapshot_token`，键与顺序固定。
 * `total` 必须 ≥ 本页条目数：`total` 是可见集合基数，先分页再过滤会让两个数对不上（02 §13）。
 */
export function createListEnvelope<T>(input: ListEnvelopeInput<T>): ListEnvelope<T> {
  const { items, total, nextCursor = null, snapshotToken } = input;
  if (!Number.isInteger(total) || total < 0) {
    throw new TypeError("total 必须是非负整数");
  }
  if (total < items.length) {
    throw new TypeError("total 必须 >= 本页条目数：先按可见集合过滤再分页（02 §10、§13）");
  }
  if (typeof snapshotToken !== "string" || snapshotToken === "") {
    throw new TypeError("snapshot_token 必须是非空字符串");
  }
  if (nextCursor !== null && nextCursor === "") {
    throw new TypeError("next_cursor 只能是 null 或非空字符串");
  }
  return {
    items: [...items],
    total,
    next_cursor: nextCursor,
    snapshot_token: snapshotToken,
  };
}
