/**
 * JSON body 读取与校验（07 §6：限制 body 大小、类型与构造校验）。
 *
 * 所有失败统一归 `invalid_request`（01 §8）：Content-Type 非 JSON、超 64 KiB、
 * 非法 UTF-8、非法 JSON 或空 body 都不向调用方暴露具体解析细节。
 */
import { MAX_BODY_BYTES } from "@server/api";
import { ERROR_CODES, HttpBoundaryError } from "@server/http";

const JSON_MEDIA_TYPE = "application/json";
const CONTENT_TYPE_HEADER = "content-type";
const CONTENT_LENGTH_HEADER = "content-length";
const DECIMAL_INTEGER_PATTERN = /^\d+$/;

function invalidRequest(cause?: unknown): HttpBoundaryError {
  return new HttpBoundaryError(ERROR_CODES.invalid_request, cause === undefined ? {} : { cause });
}

function hasJsonContentType(request: Request): boolean {
  const header = request.headers.get(CONTENT_TYPE_HEADER);
  if (header === null) {
    return false;
  }
  const mediaType = header.split(";")[0]?.trim().toLowerCase() ?? "";
  return mediaType === JSON_MEDIA_TYPE;
}

function exceedsDeclaredLength(request: Request): boolean {
  const raw = request.headers.get(CONTENT_LENGTH_HEADER);
  if (raw === null) {
    return false;
  }
  const trimmed = raw.trim();
  if (!DECIMAL_INTEGER_PATTERN.test(trimmed)) {
    throw invalidRequest();
  }
  return Number.parseInt(trimmed, 10) > MAX_BODY_BYTES;
}

async function readRequestText(request: Request): Promise<string> {
  const body = request.body;
  if (body === null) {
    throw invalidRequest();
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value === undefined) {
        continue;
      }
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        throw invalidRequest();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (cause) {
    throw invalidRequest(cause);
  }
}

export async function readJsonBody(request: Request): Promise<unknown> {
  if (!hasJsonContentType(request)) {
    throw invalidRequest();
  }
  if (exceedsDeclaredLength(request)) {
    throw invalidRequest();
  }
  const text = await readRequestText(request);
  try {
    return JSON.parse(text) as unknown;
  } catch (cause) {
    throw invalidRequest(cause);
  }
}

/**
 * DELETE / MR 动作等可选 body 场景：无 body、Content-Length=0 或纯空白视为未提供。
 * 与 readJsonBody 共用同一 64 KiB 流式上限，禁止先 clone().text() 把超大 body 读进内存。
 */
export async function readOptionalJsonBody(request: Request): Promise<unknown | undefined> {
  if (request.body === null) {
    return undefined;
  }
  if (request.headers.get(CONTENT_LENGTH_HEADER)?.trim() === "0") {
    return undefined;
  }
  if (exceedsDeclaredLength(request)) {
    throw invalidRequest();
  }
  const text = await readRequestText(request);
  if (text.trim() === "") {
    return undefined;
  }
  if (!hasJsonContentType(request)) {
    throw invalidRequest();
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (cause) {
    throw invalidRequest(cause);
  }
}
