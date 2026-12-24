/**
 * `snapshot_token` 的不透明签名令牌（02 §10「首次响应返回 snapshot_token，翻页携带并按其
 * 保证可见集合一致」、03 §5「翻页必须携带 snapshot_token」）。
 *
 * 载荷只放 scope / userId / issuedAt：
 * - `scope` 绑定资源与项目（如 `mr_list:<projectId>`），令牌不能跨列表换用；
 * - `userId` 绑定身份，避免 A 的令牌被 B 拿去翻页；
 * - `issuedAt` 决定有效期，缺省 15 分钟。
 *
 * 失效语义：令牌过期或签名不符时拒绝翻页，客户端按 03 §11 重置为第一页。
 * 令牌不缓存权限——每页仍按当前角色重算可见集合（02 §10「权限缓存禁止」）。
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { ERROR_CODES, HttpBoundaryError } from "@server/http";

/** 翻页窗口：15 分钟。超出后必须从第一页重新开始。 */
export const SNAPSHOT_TOKEN_TTL_MS = 15 * 60 * 1000;
const MAX_TOKEN_LENGTH = 512;
const MAX_SCOPE_LENGTH = 200;
const MAX_USER_ID_LENGTH = 128;
/** 允许的时钟前偏：签发出的令牌时间戳略大于本地时间不算篡改。 */
const CLOCK_SKEW_MS = 60_000;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

export interface SnapshotTokenPayload {
  readonly scope: string;
  readonly userId: string;
  /** epoch 毫秒。 */
  readonly issuedAt: number;
}

export interface SnapshotExpectation {
  readonly scope: string;
  readonly userId: string;
}

export interface SnapshotTokenCodec {
  issue(scope: string, userId: string, issuedAt: Date): string;
  verify(token: string, expected: SnapshotExpectation, now: Date): SnapshotTokenPayload;
}

/**
 * 01 §8 没有为「snapshot_token 失效」单列业务码；它和游标篡改属同一类翻页参数失败，
 * 因此复用 `invalid_cursor`（03 §11 对该码的处理同为「重置为第一页」）。
 * 已在交付说明的文档回写建议里登记为待定项。
 */
function invalidSnapshot(reason: string): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.invalid_cursor, {
    cause: { reason, token: "snapshot" },
  });
}

function assertIssuable(scope: string, userId: string, issuedAt: Date): void {
  if (typeof scope !== "string" || scope === "" || scope.length > MAX_SCOPE_LENGTH) {
    throw new TypeError(`snapshot scope 必须是 1–${MAX_SCOPE_LENGTH} 字符的非空串`);
  }
  if (typeof userId !== "string" || userId === "" || userId.length > MAX_USER_ID_LENGTH) {
    throw new TypeError("snapshot userId 必须是非空串");
  }
  if (Number.isNaN(issuedAt.getTime())) {
    throw new TypeError("snapshot issuedAt 必须是有效时间");
  }
}

function decodeSegment(segment: string): Buffer {
  if (!BASE64URL_PATTERN.test(segment)) {
    throw invalidSnapshot("charset");
  }
  const buffer = Buffer.from(segment, "base64url");
  // Node 的 base64 解码宽松，重新编码逐字比对才能挡住非规范串。
  if (buffer.toString("base64url") !== segment) {
    throw invalidSnapshot("non-canonical");
  }
  return buffer;
}

function parsePayload(text: string): SnapshotTokenPayload {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalidSnapshot("json");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalidSnapshot("shape");
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.length !== 3 || keys[0] !== "s" || keys[1] !== "t" || keys[2] !== "u") {
    throw invalidSnapshot("keys");
  }
  const scope = record.s;
  const userId = record.u;
  const issuedAt = record.t;
  if (typeof scope !== "string" || scope === "" || scope.length > MAX_SCOPE_LENGTH) {
    throw invalidSnapshot("scope");
  }
  if (typeof userId !== "string" || userId === "" || userId.length > MAX_USER_ID_LENGTH) {
    throw invalidSnapshot("user");
  }
  if (typeof issuedAt !== "number" || !Number.isFinite(issuedAt) || issuedAt <= 0) {
    throw invalidSnapshot("issued_at");
  }
  return { scope, userId, issuedAt };
}

function signSnapshotBody(secret: string, body: Buffer): string {
  return createHmac("sha256", secret).update(body).digest("base64url");
}

function issueSnapshotToken(secret: string, scope: string, userId: string, issuedAt: Date): string {
  assertIssuable(scope, userId, issuedAt);
  const body = Buffer.from(JSON.stringify({ s: scope, u: userId, t: issuedAt.getTime() }), "utf8");
  return `${body.toString("base64url")}.${signSnapshotBody(secret, body)}`;
}

function parseAndVerifySnapshot(
  secret: string,
  token: string,
  expected: SnapshotExpectation,
  now: Date,
): SnapshotTokenPayload {
  if (typeof token !== "string" || token === "" || token.length > MAX_TOKEN_LENGTH) {
    throw invalidSnapshot("length");
  }
  const segments = token.split(".");
  const [bodySegment, signatureSegment] = segments;
  if (segments.length !== 2 || bodySegment === undefined || signatureSegment === undefined) {
    throw invalidSnapshot("segments");
  }
  const body = decodeSegment(bodySegment);
  if (!BASE64URL_PATTERN.test(signatureSegment)) {
    throw invalidSnapshot("signature-charset");
  }
  const expectedSignature = Buffer.from(signSnapshotBody(secret, body), "utf8");
  const actualSignature = Buffer.from(signatureSegment, "utf8");
  if (
    expectedSignature.length !== actualSignature.length ||
    !timingSafeEqual(expectedSignature, actualSignature)
  ) {
    throw invalidSnapshot("signature-mismatch");
  }
  const payload = parsePayload(body.toString("utf8"));
  if (payload.scope !== expected.scope) {
    throw invalidSnapshot("scope-mismatch");
  }
  if (payload.userId !== expected.userId) {
    throw invalidSnapshot("user-mismatch");
  }
  assertFreshPayload(payload.issuedAt, now);
  return payload;
}

function assertFreshPayload(issuedAt: number, now: Date): void {
  const age = now.getTime() - issuedAt;
  if (age > SNAPSHOT_TOKEN_TTL_MS) {
    throw invalidSnapshot("expired");
  }
  if (age < -CLOCK_SKEW_MS) {
    throw invalidSnapshot("issued-in-future");
  }
}

export function createSnapshotTokenCodec(secret: string): SnapshotTokenCodec {
  if (typeof secret !== "string" || secret.length < 32) {
    throw new RangeError("snapshot 签名密钥至少 32 个字符");
  }
  return {
    issue: (scope, userId, issuedAt) => issueSnapshotToken(secret, scope, userId, issuedAt),
    verify: (token, expected, now) => parseAndVerifySnapshot(secret, token, expected, now),
  };
}
