import { randomUUID } from "node:crypto";

export const REQUEST_ID_HEADER = "X-Request-Id";

/**
 * 上限 128 与字符白名单是为了挡住两类输入：超长头造成的日志膨胀，
 * 以及 CRLF / 控制字符造成的日志注入（07 §4 脱敏与链路字段）。
 */
const REQUEST_ID_MAX_LENGTH = 128;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._~:+/=-]+$/;

export interface ResolvedRequestId {
  requestId: string;
  source: "incoming" | "generated";
}

export interface HeaderReader {
  get(name: string): string | null;
}

export function generateRequestId(): string {
  return randomUUID();
}

function isAcceptable(value: string): boolean {
  return value.length <= REQUEST_ID_MAX_LENGTH && REQUEST_ID_PATTERN.test(value);
}

/**
 * 入口生成或透传 requestId（01 §8、07 §4）。
 * 传入值不合法时改为生成而不抛错：错误响应本身也必须带上 requestId，
 * 若因上游头畸形而拒绝请求，就再也回不出可串联的 id。
 */
export function resolveRequestId(incoming?: string | null): ResolvedRequestId {
  const candidate = typeof incoming === "string" ? incoming.trim() : "";
  if (candidate !== "" && isAcceptable(candidate)) {
    return { requestId: candidate, source: "incoming" };
  }
  return { requestId: generateRequestId(), source: "generated" };
}

export function resolveRequestIdFromHeaders(headers: HeaderReader): ResolvedRequestId {
  return resolveRequestId(headers.get(REQUEST_ID_HEADER));
}

export function requestIdHeaders(requestId: string): Record<string, string> {
  return { [REQUEST_ID_HEADER]: requestId };
}

export function applyRequestId(
  target: { set(name: string, value: string): void },
  requestId: string,
): void {
  target.set(REQUEST_ID_HEADER, requestId);
}
