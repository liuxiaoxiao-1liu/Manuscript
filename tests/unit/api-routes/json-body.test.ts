import { describe, expect, it } from "vitest";

import { readJsonBody, readOptionalJsonBody } from "../../../app/api/_lib/json-body";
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

describe("可选 JSON body（DELETE / MR 动作）", () => {
  it("无 body 与 Content-Length=0 视为未提供", async () => {
    expect(
      await readOptionalJsonBody(new Request("http://localhost/x", { method: "DELETE" })),
    ).toBe(undefined);
    const empty = new Request("http://localhost/x", {
      method: "DELETE",
      headers: { "Content-Length": "0" },
    });
    expect(await readOptionalJsonBody(empty)).toBe(undefined);
  });

  it("纯空白 body 视为未提供，正常 JSON 可解析", async () => {
    const blank = new Request("http://localhost/x", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: "   ",
    });
    expect(await readOptionalJsonBody(blank)).toBeUndefined();

    const json = new Request("http://localhost/x", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ok: true }),
    });
    expect(await readOptionalJsonBody(json)).toEqual({ ok: true });
  });

  it("超过 64 KiB 的可选 body 同样归 invalid_request，不整段读入内存", async () => {
    const text = paddedJson(MAX_BODY_BYTES + 1);
    const request = requestWithBody(text, "application/json");
    const outcome = await readOptionalJsonBody(request).then(
      () => null,
      (cause: unknown) => cause,
    );
    expect(isHttpBoundaryError(outcome)).toBe(true);
    if (isHttpBoundaryError(outcome)) {
      expect(outcome.code).toBe(ERROR_CODES.invalid_request);
    }
  });
});
