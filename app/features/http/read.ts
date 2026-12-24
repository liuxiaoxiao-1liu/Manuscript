import { headers } from "next/headers";

import { ApiError, apiFetch } from "../../shared/api/client";

export type ReadResult<T> = { kind: "ok"; data: T } | { kind: "failure"; error: ApiError };

const WRITE_METHODS: ReadonlySet<string> = new Set(["POST", "PUT", "PATCH", "DELETE"]);
// 只接受合法主机名/IP 与可选端口，防止 Host 头注入换行或路径把自请求导向外部地址。
const HOST_PATTERN =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d{1,5})?$/i;
const FALLBACK_HOST = "localhost:3000";

// 回环地址允许明文 http，其余 Host 一律 https（03-frontend §1）。
const LOOPBACK_HOST_PATTERN = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d{1,5})?$/i;

function resolveSafeHost(rawHost: string | null): string {
  if (rawHost === null) {
    return FALLBACK_HOST;
  }
  const trimmed = rawHost.trim();
  if (trimmed.length === 0 || trimmed.length > 255 || !HOST_PATTERN.test(trimmed)) {
    return FALLBACK_HOST;
  }
  return trimmed;
}

/**
 * 同源地址解析（03-frontend §1）：回环主机走 http，其余一律 https。
 * 公网入口 http 会被边缘 308 重定向到 https，跨源重定向剥离 Cookie 会让 SSR 自请求误判未登录。
 */
export function resolveServerBaseUrl(hostHeader: string | null): string {
  const host = resolveSafeHost(hostHeader);
  const protocol = LOOPBACK_HOST_PATTERN.test(host) ? "http" : "https";
  return `${protocol}://${host}`;
}

/**
 * 服务端组件与 Server Action 里的 fetch 不解析相对路径，也拿不到浏览器 Cookie；
 * 这里补全为同源绝对地址并透传当前请求的 Cookie（01-common §7、03-frontend §1/§4）。
 */
async function getSessionCsrfToken(baseUrl: string, cookie: string | null): Promise<string | null> {
  const init: RequestInit | undefined = cookie === null ? undefined : { headers: { cookie } };
  const session = await apiFetch<{ csrf_token?: string }>(`${baseUrl}/api/auth/session`, init);
  return typeof session.csrf_token === "string" ? session.csrf_token : null;
}

export async function serverApiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  // 前端不直接依赖后端配置模块（07 §3），按当前请求的 Host 组装同源绝对地址。
  const incomingHeaders = await headers();
  const baseUrl = resolveServerBaseUrl(incomingHeaders.get("host"));
  const cookie = incomingHeaders.get("cookie");
  const outgoingHeaders = new Headers(init?.headers);
  if (cookie !== null && !outgoingHeaders.has("cookie")) {
    outgoingHeaders.set("cookie", cookie);
  }
  const method = (init?.method ?? "GET").toUpperCase();
  if (WRITE_METHODS.has(method) && !outgoingHeaders.has("X-CSRF-Token")) {
    const csrfToken = await getSessionCsrfToken(baseUrl, cookie);
    if (csrfToken !== null) {
      outgoingHeaders.set("X-CSRF-Token", csrfToken);
    }
  }
  return apiFetch<T>(`${baseUrl}${path}`, { ...init, headers: outgoingHeaders });
}

// 统一读路径：页面只关心 ok / failure，错误码到页面表现的映射见 classify.ts。
// apiFetch 已把网络异常与错误信封归一化为 ApiError，这里只做分流，不吞异常（07 §4）。
// 列表查询串由共享 buildListQuery 生成（页大小上限、游标与 snapshot_token 编码，03 §5）。
export const readResource = async <T>(path: string): Promise<ReadResult<T>> => {
  try {
    return { kind: "ok", data: await serverApiFetch<T>(path) };
  } catch (error) {
    if (!(error instanceof ApiError)) {
      throw error;
    }
    return { kind: "failure", error };
  }
};
