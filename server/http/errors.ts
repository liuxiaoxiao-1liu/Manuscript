import { ERROR_CODE, ERROR_HTTP, MR_STATUS, type ErrorCode, type MrStatus } from "@contracts/enums";
import { REQUEST_ID_HEADER } from "./request-id";

/**
 * D-10 要求错误码只能来自 contracts（eslint 也禁止裸字面量），
 * 这里由 ERROR_CODE 派生「码 → 码」取值表，供需要点名的位置使用。
 */
export const ERROR_CODES: Readonly<Record<ErrorCode, ErrorCode>> = Object.freeze(
  Object.fromEntries(ERROR_CODE.map((code) => [code, code])) as Record<ErrorCode, ErrorCode>,
);

/**
 * 01 §7：接口与测试只用枚举值，中文只出现在界面文案层（03 §11 由前端按 code 映射文案）。
 * 文案按码固定，不接受调用方传入自由文本：自由文本是堆栈、SQL、依赖版本泄漏进响应体的入口（01 §8、07 §4）。
 */
export const ERROR_MESSAGES: Readonly<Record<ErrorCode, string>> = Object.freeze({
  not_found: "resource not found or not visible",
  forbidden: "operation not permitted for this resource",
  missing_revision: "missing expected_main_revision_token",
  main_advanced: "main revision advanced",
  conflict_detected: "main revision conflicts on shared paragraphs",
  self_review_no_longer_valid: "self review eligibility no longer valid",
  assignee_invalid: "assignee candidate invalid",
  invite_role_invalid: "invite role invalid",
  page_size_exceeded: "page size exceeds limit",
  invalid_cursor: "cursor invalid or tampered",
  invite_invalid: "invite invalid",
  project_archived: "project archived",
  invalid_transition: "invalid state transition",
  transfer_target_invalid: "transfer target invalid",
  active_mr_exists: "active merge request exists",
  collaborator_invalid: "collaborator invalid",
  invalid_request: "request invalid",
  unauthenticated: "authentication required",
  invalid_credentials: "credentials invalid",
  rate_limited: "too many requests",
});

export interface ErrorPayload {
  code: ErrorCode;
  message: string;
  requestId: string;
  status?: MrStatus;
  current_main_revision_token?: string;
}

export interface ErrorEnvelope {
  error: ErrorPayload;
}

export interface ErrorContext {
  requestId: string;
  status?: MrStatus;
  currentMainRevisionToken?: string;
}

export interface HttpErrorResponse {
  status: number;
  headers: Record<string, string>;
  body: ErrorEnvelope;
}

const REVISION_TOKEN_PATTERN = /^[A-Za-z0-9._~:+/=-]+$/;
const REVISION_TOKEN_MAX_LENGTH = 256;

export class HttpBoundaryError extends Error {
  readonly code: ErrorCode;
  readonly status: MrStatus | undefined;
  readonly currentMainRevisionToken: string | undefined;

  constructor(
    code: ErrorCode,
    options: { status?: MrStatus; currentMainRevisionToken?: string; cause?: unknown } = {},
  ) {
    super(ERROR_MESSAGES[code], options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "HttpBoundaryError";
    this.code = code;
    this.status = options.status;
    this.currentMainRevisionToken = options.currentMainRevisionToken;
  }
}

export function isHttpBoundaryError(value: unknown): value is HttpBoundaryError {
  return value instanceof HttpBoundaryError;
}

export function errorHttpStatus(code: ErrorCode): number {
  return ERROR_HTTP[code];
}

function assertStatusIsKnown(status: MrStatus): void {
  if (!MR_STATUS.includes(status)) {
    throw new TypeError(`未知状态值：${String(status)}，见 01 §4`);
  }
}

function assertContextShape(code: ErrorCode, context: ErrorContext): void {
  if (typeof context.requestId !== "string" || context.requestId.trim() === "") {
    throw new TypeError("requestId 必填：所有错误响应必须带 error.requestId（01 §8）");
  }
  if (context.status !== undefined) {
    if (code !== ERROR_CODES.invalid_transition) {
      throw new TypeError(`status 仅状态迁移类可用，${code} 不得携带（01 §7）`);
    }
    assertStatusIsKnown(context.status);
  }
  if (context.currentMainRevisionToken !== undefined) {
    if (code !== ERROR_CODES.main_advanced) {
      throw new TypeError(
        `current_main_revision_token 仅 main_advanced 可用，${code} 不得携带（01 §7）`,
      );
    }
    const token = context.currentMainRevisionToken;
    if (
      token === "" ||
      token.length > REVISION_TOKEN_MAX_LENGTH ||
      !REVISION_TOKEN_PATTERN.test(token)
    ) {
      throw new TypeError("current_main_revision_token 必须是合法的 revision token");
    }
  }
  if (code === ERROR_CODES.main_advanced && context.currentMainRevisionToken === undefined) {
    throw new TypeError("main_advanced 必须附新 token（01 §8）");
  }
}

/**
 * 01 §7 信封键集是契约，这里按「有值才出现」组装，避免把 undefined 写成 null 造成键集漂移。
 */
export function buildErrorEnvelope(code: ErrorCode, context: ErrorContext): ErrorEnvelope {
  assertContextShape(code, context);
  const payload: ErrorPayload = {
    code,
    message: ERROR_MESSAGES[code],
    requestId: context.requestId,
  };
  if (context.status !== undefined) {
    payload.status = context.status;
  }
  if (context.currentMainRevisionToken !== undefined) {
    payload.current_main_revision_token = context.currentMainRevisionToken;
  }
  return { error: payload };
}

export function toErrorResponse(error: HttpBoundaryError, requestId: string): HttpErrorResponse {
  const context: ErrorContext = { requestId };
  if (error.status !== undefined) {
    context.status = error.status;
  }
  if (error.currentMainRevisionToken !== undefined) {
    context.currentMainRevisionToken = error.currentMainRevisionToken;
  }
  return {
    status: errorHttpStatus(error.code),
    headers: { [REQUEST_ID_HEADER]: requestId },
    body: buildErrorEnvelope(error.code, context),
  };
}

/** 不可见一律 404（01 §8 边界、07 §7、02 §13 反面清单）。 */
export function notVisible(cause?: unknown): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.not_found, cause === undefined ? {} : { cause });
}

/** 可见但操作不被允许才 403；不得用 403 暗示资源存在（01 §8）。 */
export function visibleButForbidden(cause?: unknown): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.forbidden, cause === undefined ? {} : { cause });
}
