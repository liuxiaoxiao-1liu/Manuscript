import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * 令牌原语（02 §14.3、§14.4）。
 *
 * 服务端只存哈希，明文只出现在 `Set-Cookie` 与登录响应体；因此本模块只产出
 * 「明文 + 摘要」成对结果，调用方没有「只拿明文」或「只拿摘要」的入口可用错。
 */

/** 02 §14.3：≥ 128 bit CSPRNG；这里取 256 bit，Base64URL 编码后 43 个字符。 */
export const TOKEN_BYTES = 32;

const DIGEST_BYTES = 32;

export function generateToken(byteLength: number = TOKEN_BYTES): string {
  if (!Number.isInteger(byteLength) || byteLength < 16) {
    throw new TypeError("令牌长度不足 128 bit（02 §14.3）");
  }
  return randomBytes(byteLength).toString("base64url");
}

/** 会话令牌与 CSRF 令牌共用同一摘要口径，避免两处各写一套哈希。 */
export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export interface TokenDigest {
  /** 明文，只允许进 Cookie / 响应体。 */
  readonly token: string;
  /** 落库值。 */
  readonly digest: string;
}

export function generateTokenWithDigest(byteLength: number = TOKEN_BYTES): TokenDigest {
  const token = generateToken(byteLength);
  return { token, digest: sha256Hex(token) };
}

export type DigestComparator = (expected: Buffer, presented: Buffer) => boolean;

export const defaultDigestComparator: DigestComparator = (expected, presented) =>
  timingSafeEqual(expected, presented);

function decodeDigest(hex: string): Buffer | null {
  if (hex.length !== DIGEST_BYTES * 2) {
    return null;
  }
  const buffer = Buffer.from(hex, "hex");
  return buffer.length === DIGEST_BYTES ? buffer : null;
}

/**
 * 摘要比较：先哈希再比较定长摘要，长度差异不会提前短路，
 * 因此 `timingSafeEqual` 的耗时与输入长度无关（07 §7 CSRF、02 §14.2 常数时间）。
 */
export function timingSafeDigestEqual(
  expectedDigest: string,
  presentedDigest: string,
  compare: DigestComparator = defaultDigestComparator,
): boolean {
  const expected = decodeDigest(expectedDigest);
  const presented = decodeDigest(presentedDigest);
  if (expected === null || presented === null) {
    return false;
  }
  return compare(expected, presented);
}

/** 校验一个明文令牌是否匹配存储摘要：先取摘要，比较过程不接触明文。 */
export function matchesDigest(
  storedDigest: string,
  presentedToken: string,
  compare: DigestComparator = defaultDigestComparator,
): boolean {
  return timingSafeDigestEqual(storedDigest, sha256Hex(presentedToken), compare);
}
