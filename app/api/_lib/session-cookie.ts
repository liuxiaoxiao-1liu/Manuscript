/**
 * 会话 Cookie 的读写（01 §7「会话载体」、02 §14.3）。
 *
 * 属性一律在这里组装：名 `ms_session`、`HttpOnly`、`SameSite=Lax`、`Path=/`、
 * 生产环境 `Secure`、不设 `Domain`，登出用 `Max-Age=0` 清除。
 * 明文令牌只允许出现在 `Set-Cookie`，不得进响应体、URL 与日志。
 */
import { SESSION_COOKIE_NAME } from "@server/auth";

const COOKIE_PATH = "/";
const COOKIE_HEADER = "Cookie";
const EXPIRED_AT = "Thu, 01 Jan 1970 00:00:00 GMT";

export interface SessionCookieOptions {
  /** 02 §14.3：生产环境才加 `Secure`，本地 http 开发环境加了反而收不到。 */
  readonly secure: boolean;
}

/** 读请求里的会话令牌；缺失或空值都回 null，由调用方按「无会话」处理。 */
export function readSessionToken(request: Request): string | null {
  const header = request.headers.get(COOKIE_HEADER);
  if (header === null) {
    return null;
  }
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) {
      continue;
    }
    if (part.slice(0, separator).trim() !== SESSION_COOKIE_NAME) {
      continue;
    }
    const value = part.slice(separator + 1).trim();
    return value === "" ? null : value;
  }
  return null;
}

function attributes(secure: boolean): string {
  const base = `Path=${COOKIE_PATH}; HttpOnly; SameSite=Lax`;
  return secure ? `${base}; Secure` : base;
}

/** 02 §14.3：绝对有效期，`Max-Age` 取 `expires_at` 与当前时刻之差，不随活动续期。 */
export function issueSessionCookie(
  token: string,
  expiresAt: Date,
  now: Date,
  options: SessionCookieOptions,
): string {
  const remainingMs = expiresAt.getTime() - now.getTime();
  const maxAgeSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${attributes(options.secure)}; Max-Age=${maxAgeSeconds}`;
}

/** 02 §14.3 登出：清除 Cookie，值置空、`Max-Age=0`，属性与下发时一致。 */
export function expireSessionCookie(options: SessionCookieOptions): string {
  return `${SESSION_COOKIE_NAME}=; ${attributes(options.secure)}; Max-Age=0; Expires=${EXPIRED_AT}`;
}
