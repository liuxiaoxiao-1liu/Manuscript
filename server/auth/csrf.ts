import { createHmac } from "node:crypto";

import { FORBIDDEN } from "../repositories/contract-bindings";
import {
  generateTokenWithDigest,
  matchesDigest,
  sha256Hex,
  type DigestComparator,
  type TokenDigest,
} from "./tokens";
import type { ErrorCode } from "./error-codes";

/**
 * CSRF 令牌（02 §14.4、01 §7）。
 *
 * 一会话一令牌，服务端只存 `csrf_token_hash`；校验必须走恒定时间比较，
 * 且缺失与不匹配对外同形（403 forbidden），不区分原因。
 */

export function createCsrfToken(): TokenDigest {
  return generateTokenWithDigest();
}

/**
 * 02 §14.4：与会话令牌确定性派生 CSRF 令牌（HMAC-SHA256），同一会话内保持稳定：
 * 会话查询无需换发新令牌或写库，多标签页并发也不会互相使令牌失效。
 */
export function deriveCsrfToken(secret: string, sessionToken: string): TokenDigest {
  const token = createHmac("sha256", secret).update(`csrf:${sessionToken}`).digest("base64url");
  return { token, digest: sha256Hex(token) };
}

export interface CsrfRejected {
  readonly ok: false;
  readonly code: ErrorCode;
}

export type CsrfCheck = { readonly ok: true } | CsrfRejected;

/**
 * 缺失（`undefined` / `null` / 空串）与不匹配都返回 forbidden；
 * 空串走同一条比较路径，避免用「有没有传」区分请求来源。
 */
export function checkCsrf(
  storedDigest: string,
  presentedToken: string | null | undefined,
  compare?: DigestComparator,
): CsrfCheck {
  if (presentedToken === null || presentedToken === undefined || presentedToken === "") {
    return { ok: false, code: FORBIDDEN };
  }
  const matched =
    compare === undefined
      ? matchesDigest(storedDigest, presentedToken)
      : matchesDigest(storedDigest, presentedToken, compare);
  return matched ? { ok: true } : { ok: false, code: FORBIDDEN };
}
