/**
 * 认证接口的 HTTP 边界统一包装（07 §4、§6、01 §8）。
 *
 * 只负责 requestId、错误信封、Cache-Control 与 JSON 组装：
 * 业务结果与业务码由 server/auth 给出，HTTP 状态由 server/http 映射（07 §3）。
 */
import {
  CACHE_CONTROL_HEADER,
  REQUEST_ID_HEADER,
  isHttpBoundaryError,
  privateNoStoreHeaders,
  resolveRequestIdFromHeaders,
  toErrorResponse,
  type HttpBoundaryError,
} from "@server/http";
import { createLogger, type Logger } from "@server/observability/logger";

const JSON_CONTENT_TYPE = "application/json; charset=utf-8";
const INTERNAL_ERROR_MESSAGE = "internal server error";

export interface ApiRouteContext {
  readonly request: Request;
  readonly requestId: string;
}

export interface ApiRouteResult {
  readonly status: number;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  /** 成功响应可显式覆盖 Cache-Control；未声明时仍由包装统一设 private, no-store。 */
  readonly cacheControl?: string;
}

export type ApiRouteAction = (context: ApiRouteContext) => Promise<ApiRouteResult> | ApiRouteResult;

export type ApiRouteHandler = (request: Request) => Promise<Response>;

export interface ApiRouteOptions {
  readonly logger?: Logger;
}

function noStoreValue(): string {
  return privateNoStoreHeaders()[CACHE_CONTROL_HEADER] ?? "no-store";
}

function applyCommonHeaders(target: Headers, requestId: string, cacheControl?: string): void {
  target.set(CACHE_CONTROL_HEADER, cacheControl ?? noStoreValue());
  target.set(REQUEST_ID_HEADER, requestId);
}

function buildSuccessResponse(result: ApiRouteResult, requestId: string): Response {
  const headers = new Headers();
  if (result.headers !== undefined) {
    for (const [name, value] of Object.entries(result.headers)) {
      headers.set(name, value);
    }
  }
  applyCommonHeaders(headers, requestId, result.cacheControl);

  const hasBody = result.body !== undefined && result.status !== 204;
  const body = hasBody ? JSON.stringify(result.body) : null;
  if (hasBody) {
    headers.set("Content-Type", JSON_CONTENT_TYPE);
  }
  return new Response(body, { status: result.status, headers });
}

function buildHttpErrorResponse(error: HttpBoundaryError, requestId: string): Response {
  const mapped = toErrorResponse(error, requestId);
  const headers = new Headers();
  for (const [name, value] of Object.entries(mapped.headers)) {
    headers.set(name, value);
  }
  applyCommonHeaders(headers, requestId);
  headers.set("Content-Type", JSON_CONTENT_TYPE);
  return new Response(JSON.stringify(mapped.body), { status: mapped.status, headers });
}

/**
 * 契约没有 5xx 业务码（01 §8 的 20 个码全部有明确 HTTP 映射），
 * 因此未知异常不伪造业务码，只回通用 500、保留 requestId 与请求头（待定项见交付说明）。
 */
function buildUnexpectedErrorResponse(requestId: string): Response {
  const headers = new Headers();
  applyCommonHeaders(headers, requestId);
  headers.set("Content-Type", JSON_CONTENT_TYPE);
  const body = { error: { message: INTERNAL_ERROR_MESSAGE, requestId } };
  return new Response(JSON.stringify(body), { status: 500, headers });
}

function logUnexpectedError(logger: Logger, requestId: string, error: unknown): void {
  const detail =
    error instanceof Error
      ? { name: error.name, message: error.message, stack: error.stack }
      : { value: String(error) };
  logger.error("http.unhandled_error", { requestId, error: detail });
}

/**
 * 生成/透传 `X-Request-Id`：成功与错误响应都带头；
 * `HttpBoundaryError` 走 server/http 的信封与 HTTP 映射，其它异常统一 500 且不泄漏堆栈。
 */
export function createApiRoute(
  action: ApiRouteAction,
  options: ApiRouteOptions = {},
): ApiRouteHandler {
  const logger = options.logger ?? createLogger("http", "error");

  return async (request: Request): Promise<Response> => {
    const { requestId } = resolveRequestIdFromHeaders(request.headers);
    try {
      const result = await action({ request, requestId });
      return buildSuccessResponse(result, requestId);
    } catch (error) {
      if (isHttpBoundaryError(error)) {
        return buildHttpErrorResponse(error, requestId);
      }
      logUnexpectedError(logger, requestId, error);
      return buildUnexpectedErrorResponse(requestId);
    }
  };
}
