export const ETAG_HEADER = "ETag";
export const CACHE_CONTROL_HEADER = "Cache-Control";

const PUBLIC_PAGE_CACHE_CONTROL = "public, max-age=0, must-revalidate";
/** 权限数据与权限相关响应一律不可缓存（README「三个不可协商」、02 §10）。 */
const PRIVATE_NO_STORE = "private, no-store";
/** 可见 ASCII 去掉双引号：ETag 值是 quoted-string，含引号或控制字符即可伪造响应头。 */
const ETAG_TOKEN_PATTERN = /^[\x21\x23-\x7E]+$/;

function assertToken(token: string): void {
  if (typeof token !== "string" || token === "" || !ETAG_TOKEN_PATTERN.test(token)) {
    throw new TypeError("main_revision_token 必须是非空的可打印 ASCII 串（不含双引号）");
  }
}

/**
 * 02 §10：公开页 `ETag = main_revision_token`。
 * 值按 HTTP 的 quoted-string 写成 `"token"`；要拿回 token 语义用 readEtagToken，
 * 直接字符串比较会因引号误判（视为契约缺口，已列入文档回写建议）。
 */
export function toEtagValue(mainRevisionToken: string): string {
  assertToken(mainRevisionToken);
  return `"${mainRevisionToken}"`;
}

export function publicPageHeaders(mainRevisionToken: string): Record<string, string> {
  return {
    [ETAG_HEADER]: toEtagValue(mainRevisionToken),
    [CACHE_CONTROL_HEADER]: PUBLIC_PAGE_CACHE_CONTROL,
  };
}

export function privateNoStoreHeaders(): Record<string, string> {
  return { [CACHE_CONTROL_HEADER]: PRIVATE_NO_STORE };
}

export function readEtagToken(headerValue: string | null): string | null {
  if (typeof headerValue !== "string") {
    return null;
  }
  const trimmed = headerValue.trim();
  if (trimmed === "") {
    return null;
  }
  const strong = trimmed.startsWith("W/") ? trimmed.slice(2).trim() : trimmed;
  const unquoted =
    strong.length >= 2 && strong.startsWith('"') && strong.endsWith('"')
      ? strong.slice(1, -1)
      : strong;
  return unquoted === "" ? null : unquoted;
}

/** 05 §3#5：公开页在 `main_revision_token` 未变时返回 304。 */
export function isNotModified(ifNoneMatch: string | null, mainRevisionToken: string): boolean {
  if (typeof ifNoneMatch !== "string") {
    return false;
  }
  for (const candidate of ifNoneMatch.split(",")) {
    const value = candidate.trim();
    if (value === "") {
      continue;
    }
    if (value === "*") {
      return true;
    }
    if (readEtagToken(value) === mainRevisionToken) {
      return true;
    }
  }
  return false;
}

export function publicPageStatus(ifNoneMatch: string | null, mainRevisionToken: string): 200 | 304 {
  return isNotModified(ifNoneMatch, mainRevisionToken) ? 304 : 200;
}
