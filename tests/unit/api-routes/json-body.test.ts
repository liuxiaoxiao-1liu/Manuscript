import { describe, expect, it } from "vitest";

import { readJsonBody } from "../../../app/api/_lib/json-body";
import { MAX_BODY_BYTES } from "@server/api";
import { ERROR_CODES, HttpBoundaryError, isHttpBoundaryError } from "@server/http";

function requestWithBody(body: BodyInit | null, contentType?: string): Request {
  const headers: Record<string, string> = {};
  if (contentType !== undefined) {
    headers["Content-Type"] = contentType;
  }
  return new Request("http://localhost/api/auth/login", { method: "POST", headers, body });
}

async function expectInvalidRequest(request: Request): Promise<HttpBoundaryError> {
  const outcome = await readJsonBody(request).then(
    () => null,
    (cause: unknown) => cause,
  );
  expect(isHttpBoundaryError(outcome)).toBe(true);
  if (!isHttpBoundaryError(outcome)) {
    throw new Error("期望 readJsonBody 抛出 HttpBoundaryError");
  }
  expect(outcome.code).toBe(ERROR_CODES.invalid_request);
  return outcome;
}

function paddedJson(targetBytes: number): string {
  const prefix = '{"v":"';
  const suffix = '"}';
  const padding = "a".repeat(targetBytes - prefix.length - suffix.length);
  return `${prefix}${padding}${suffix}`;
}

describe("JSON body 校验", () => {
  it("application/json 正常解析", async () => {
    const parsed = await readJsonBody(
      requestWithBody(JSON.stringify({ email: "a@example.test" }), "application/json"),
    );
    expect(parsed).toEqual({ email: "a@example.test" });
  });

  it("接受带 charset 参数的 application/json", async () => {
    const parsed = await readJsonBody(
      requestWithBody(JSON.stringify({ ok: 1 }), "application/json; charset=utf-8"),
    );
    expect(parsed).toEqual({ ok: 1 });
  });

  it("缺失 Content-Type 归 invalid_request", async () => {
    await expectInvalidRequest(requestWithBody(JSON.stringify({ ok: 1 })));
  });

  it("非 JSON Content-Type 归 invalid_request", async () => {
    await expectInvalidRequest(requestWithBody(JSON.stringify({ ok: 1 }), "text/plain"));
  });

  it("非法 JSON 归 invalid_request", async () => {
    await expectInvalidRequest(requestWithBody("{not-json", "application/json"));
  });

  it("空 body 归 invalid_request", async () => {
    await expectInvalidRequest(requestWithBody(null, "application/json"));
  });

  it("非法 UTF-8 字节归 invalid_request", async () => {
    const bytes = new Uint8Array([0xff, 0xfe, 0xfd]);
    await expectInvalidRequest(requestWithBody(bytes, "application/json"));
  });
});

describe("64 KiB body 上限", () => {
  it("恰好 64 KiB 的 JSON 可读取", async () => {
    const text = paddedJson(MAX_BODY_BYTES);
    expect(new TextEncoder().encode(text).byteLength).toBe(MAX_BODY_BYTES);
    const parsed = await readJsonBody(requestWithBody(text, "application/json"));
    expect(parsed).toBeTypeOf("object");
  });

  it("超过 64 KiB 的 JSON 归 invalid_request", async () => {
    const text = paddedJson(MAX_BODY_BYTES + 1);
    expect(new TextEncoder().encode(text).byteLength).toBe(MAX_BODY_BYTES + 1);
    await expectInvalidRequest(requestWithBody(text, "application/json"));
  });
});
