import { describe, expect, it } from "vitest";
import {
  REQUEST_ID_HEADER,
  applyRequestId,
  generateRequestId,
  requestIdHeaders,
  resolveRequestId,
  resolveRequestIdFromHeaders,
  type HeaderReader,
} from "@server/http";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function fakeHeaders(entries: Record<string, string>): HeaderReader {
  const lowered = new Map(
    Object.entries(entries).map(([key, value]) => [key.toLowerCase(), value]),
  );
  return { get: (name) => lowered.get(name.toLowerCase()) ?? null };
}

describe("requestId 生成", () => {
  it("缺省时生成 UUID v4", () => {
    const resolved = resolveRequestId(undefined);
    expect(resolved.source).toBe("generated");
    expect(resolved.requestId).toMatch(UUID_V4);
  });

  it("null 与空串同样视为缺省", () => {
    expect(resolveRequestId(null).source).toBe("generated");
    expect(resolveRequestId("").source).toBe("generated");
    expect(resolveRequestId("   ").source).toBe("generated");
  });

  it("连续生成不重复", () => {
    const ids = new Set(Array.from({ length: 200 }, () => generateRequestId()));
    expect(ids.size).toBe(200);
  });
});

describe("requestId 透传", () => {
  it("传入合法值时原样透传", () => {
    const resolved = resolveRequestId("trace-01HZX-abc.123");
    expect(resolved.source).toBe("incoming");
    expect(resolved.requestId).toBe("trace-01HZX-abc.123");
  });

  it("从请求头读取，大小写不敏感", () => {
    const resolved = resolveRequestIdFromHeaders(fakeHeaders({ "x-request-id": "upstream-7" }));
    expect(resolved.source).toBe("incoming");
    expect(resolved.requestId).toBe("upstream-7");
  });

  it("请求头缺失时生成", () => {
    const resolved = resolveRequestIdFromHeaders(fakeHeaders({}));
    expect(resolved.source).toBe("generated");
    expect(resolved.requestId).toMatch(UUID_V4);
  });

  it("非法传入值改为生成，避免日志注入与超长头", () => {
    const illegal = ["has space", "line\nbreak", "x".repeat(129), "<script>", "id\t1"];
    for (const value of illegal) {
      const resolved = resolveRequestId(value);
      expect(resolved.source).toBe("generated");
      expect(resolved.requestId).not.toBe(value);
      expect(resolved.requestId).toMatch(UUID_V4);
    }
  });
});

describe("响应头", () => {
  it("响应头键固定为 X-Request-Id", () => {
    expect(REQUEST_ID_HEADER).toBe("X-Request-Id");
    expect(requestIdHeaders("rid-1")).toEqual({ "X-Request-Id": "rid-1" });
  });

  it("applyRequestId 写入同一个头", () => {
    const calls: Array<[string, string]> = [];
    applyRequestId(
      {
        set: (name, value) => {
          calls.push([name, value]);
        },
      },
      "rid-2",
    );
    expect(calls).toEqual([["X-Request-Id", "rid-2"]]);
  });
});
