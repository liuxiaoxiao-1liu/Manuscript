// 统一请求封装：同源 + Cookie 凭据、X-Request-Id 透传、错误归一化、列表信封透传。
// 业务规则见 01-common §7/§8 与 03-frontend §5/§6/§11；本文件不推断权限。

import { ERROR_CODE, type ErrorCode } from "@contracts/enums";

import type { CsrfTokenStore } from "./csrf";
import type { PermissionTracker } from "./permission";
import type { ListEnvelope } from "./types";

export const REQUEST_ID_HEADER = "X-Request-Id";

/** 写请求的 CSRF 头，令牌与会话绑定（01 §7、03 §11）。 */
export const CSRF_TOKEN_HEADER = "X-CSRF-Token";

/** 页大小上限，见 03-frontend §5：不要请求比 100 更大的值。 */
export const MAX_PAGE_SIZE = 100;

const GENERIC_ERROR_MESSAGE = "请求失败，请稍后重试";
const NETWORK_ERROR_MESSAGE = "网络异常，请稍后重试";
const REQUEST_TIMEOUT_MS = 15_000;

const [NOT_FOUND_CODE, FORBIDDEN_CODE] = ERROR_CODE;
const ERROR_CODE_SET: ReadonlySet<string> = new Set<string>(ERROR_CODE);

export interface ApiErrorInit {
  code: ErrorCode;
  message: string;
  status: number;
  requestId: string;
  currentMainRevisionToken?: string | undefined;
  cause?: unknown;
}

/**
 * 契约错误信封归一化后的统一错误类型，见 01-common §7。
 * status 为 0 表示请求没有到达服务端（网络异常）。
 */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly requestId: string;
  readonly currentMainRevisionToken?: string;

  constructor(init: ApiErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = "ApiError";
    this.code = init.code;
    this.status = init.status;
    this.requestId = init.requestId;
    if (init.currentMainRevisionToken !== undefined) {
      this.currentMainRevisionToken = init.currentMainRevisionToken;
    }
  }
}

export interface ListParams {
  cursor?: string | null;
  pageSize?: number;
  snapshotToken?: string | null;
}

export interface ApiRequestOptions {
  /**
   * 需要 permission_version 失效通知时显式传入。
   * 不传则 apiFetch 不读写任何共享状态；RSC 路径一律不传（07 §5）。
   */
  permissionTracker?: PermissionTracker | undefined;
  /**
   * CSRF 令牌来源，只在写请求上使用。
   * 不注入时不发送 X-CSRF-Token，读请求与 RSC 路径保持零副作用（03 §11、07 §14）。
   */
  csrfTokenStore?: CsrfTokenStore | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && ERROR_CODE_SET.has(value);
}

function readHeader(headers: RequestInit["headers"], name: string): string | null {
  if (headers === undefined) {
    return null;
  }
  return new Headers(headers).get(name);
}

/** 请求号由客户端生成并透传，保证服务端日志与前端提示能按同一个值串联（01 §8）。 */
function createRequestId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi !== undefined && typeof cryptoApi.randomUUID === "function") {
    return cryptoApi.randomUUID();
  }
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const WRITE_METHODS: ReadonlySet<string> = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function isWriteMethod(method: string | undefined): boolean {
  return WRITE_METHODS.has((method ?? "GET").toUpperCase());
}

function buildRequestInit(
  init: RequestInit | undefined,
  requestId: string,
  csrfTokenStore: CsrfTokenStore | undefined,
): RequestInit {
  const headers = new Headers(init?.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  if (!headers.has(REQUEST_ID_HEADER)) {
    headers.set(REQUEST_ID_HEADER, requestId);
  }
  if (
    isWriteMethod(init?.method) &&
    csrfTokenStore !== undefined &&
    !headers.has(CSRF_TOKEN_HEADER)
  ) {
    const csrfToken = csrfTokenStore.get();
    if (csrfToken !== null && csrfToken.length > 0) {
      headers.set(CSRF_TOKEN_HEADER, csrfToken);
    }
  }
  const hasBody = init?.body !== undefined && init.body !== null;
  if (hasBody && typeof init?.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return {
    ...init,
    headers,
    // Cookie 鉴权走同源凭据；权限相关响应一律不缓存（03 §6、07 §7）。
    credentials: "same-origin",
    cache: "no-store",
  };
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length === 0) {
    return undefined;
  }
  const contentType = response.headers.get("Content-Type") ?? "";
  if (!contentType.includes("json")) {
    return text;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/**
 * 非契约错误（网络异常、非信封 5xx、非信封 401）没有可信业务码。
 * 401 在契约里对应 unauthenticated 与 invalid_credentials 两个码（01 §8），
 * 缺信封时无法区分「会话失效」与「凭证错误」，因此统一落到 forbidden：
 * 只做原位提示，既不跳 404 页也不跳登录页，避免替用户编造结论（03 §4、§11）。
 */
function fallbackCodeFor(status: number): ErrorCode {
  return status === 404 ? NOT_FOUND_CODE : FORBIDDEN_CODE;
}

function toApiError(status: number, body: unknown, headerRequestId: string): ApiError {
  const envelope = isRecord(body) && isRecord(body["error"]) ? body["error"] : null;
  const code =
    envelope !== null && isErrorCode(envelope["code"]) ? envelope["code"] : fallbackCodeFor(status);
  const rawMessage = envelope?.["message"];
  const message =
    typeof rawMessage === "string" && rawMessage.length > 0 ? rawMessage : GENERIC_ERROR_MESSAGE;
  const rawRequestId = envelope?.["requestId"];
  const requestId =
    typeof rawRequestId === "string" && rawRequestId.length > 0 ? rawRequestId : headerRequestId;
  const rawToken = envelope?.["current_main_revision_token"];
  const token = typeof rawToken === "string" ? rawToken : undefined;
  return new ApiError({
    code,
    message,
    status,
    requestId,
    currentMainRevisionToken: token,
  });
}

async function send(
  path: string,
  init: RequestInit | undefined,
  requestId: string,
  csrfTokenStore: CsrfTokenStore | undefined,
): Promise<Response> {
  const requestInit = buildRequestInit(init, requestId, csrfTokenStore);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const externalSignal = init?.signal;
  const onExternalAbort = (): void => controller.abort();
  if (externalSignal != null) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  try {
    return await fetch(path, { ...requestInit, signal: controller.signal });
  } catch (cause) {
    throw new ApiError({
      code: fallbackCodeFor(0),
      message: NETWORK_ERROR_MESSAGE,
      status: 0,
      requestId,
      cause,
    });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

/**
 * 只在调用方显式给了 tracker 时才观察 permission_version：
 * 未传时 apiFetch 完全无副作用，服务端渲染路径不会写入跨请求共享的状态（07 §5、03 §6）。
 */
function trackPermissionVersion(body: unknown, tracker: PermissionTracker | undefined): void {
  if (tracker === undefined || !isRecord(body)) {
    return;
  }
  tracker.observe(body["permission_version"]);
}

/**
 * 同源请求。请求号优先取调用方传入的 X-Request-Id，否则本地生成并透传。
 * 成功返回解析后的 JSON；204 无正文时返回 undefined。
 *
 * 401 `unauthenticated` 只归一化为 ApiError：不自动重试、不吞掉原始 cause，
 * 跳登录与回原路径由页面按 errorPolicy(code).kind === "login" 处理（03 §4、§11）。
 */
export async function apiFetch<T>(
  path: string,
  init?: RequestInit,
  options?: ApiRequestOptions,
): Promise<T> {
  const requestId = readHeader(init?.headers, REQUEST_ID_HEADER) ?? createRequestId();
  const response = await send(path, init, requestId, options?.csrfTokenStore);
  const headerRequestId = response.headers.get(REQUEST_ID_HEADER) ?? requestId;
  const body = await readBody(response);
  trackPermissionVersion(body, options?.permissionTracker);
  if (!response.ok) {
    throw toApiError(response.status, body, headerRequestId);
  }
  return body as T;
}

function clampPageSize(pageSize: number): number {
  const normalized = Math.trunc(pageSize);
  if (!Number.isFinite(normalized) || normalized < 1) {
    return 1;
  }
  return Math.min(normalized, MAX_PAGE_SIZE);
}

/** 拼列表查询参数；游标与快照 token 只做编码透传，不解析、不拼接（03 §5）。 */
export function buildListQuery(path: string, params: ListParams = {}): string {
  const search = new URLSearchParams();
  if (typeof params.cursor === "string" && params.cursor.length > 0) {
    search.set("cursor", params.cursor);
  }
  if (typeof params.snapshotToken === "string" && params.snapshotToken.length > 0) {
    search.set("snapshot_token", params.snapshotToken);
  }
  if (params.pageSize !== undefined) {
    search.set("page_size", String(clampPageSize(params.pageSize)));
  }
  const query = search.toString();
  if (query.length === 0) {
    return path;
  }
  return `${path}${path.includes("?") ? "&" : "?"}${query}`;
}

/**
 * 列表请求。翻页必须带首次响应的 snapshot_token，total 直接展示，
 * 信封字段原样返回，见 03-frontend §5。
 */
export async function fetchList<T>(
  path: string,
  params: ListParams = {},
  options?: ApiRequestOptions,
): Promise<ListEnvelope<T>> {
  return apiFetch<ListEnvelope<T>>(buildListQuery(path, params), undefined, options);
}
