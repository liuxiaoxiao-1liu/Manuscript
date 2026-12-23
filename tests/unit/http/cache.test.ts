import { describe, expect, it } from "vitest";
import {
  CACHE_CONTROL_HEADER,
  ETAG_HEADER,
  isNotModified,
  privateNoStoreHeaders,
  publicPageHeaders,
  publicPageStatus,
  readEtagToken,
  toEtagValue,
} from "@server/http";

describe("公开页缓存头", () => {
  it("ETag 等于 main_revision_token，未变时 304", () => {
    const headers = publicPageHeaders("rev-2026-12-15-7");
    expect(Object.keys(headers)).toEqual([ETAG_HEADER, CACHE_CONTROL_HEADER]);
    expect(readEtagToken(headers[ETAG_HEADER] ?? null)).toBe("rev-2026-12-15-7");
    expect(headers[ETAG_HEADER]).toBe('"rev-2026-12-15-7"');
    expect(headers[CACHE_CONTROL_HEADER]).toBe("public, max-age=0, must-revalidate");
    expect(headers[CACHE_CONTROL_HEADER]).not.toContain("no-store");
  });

  it("ETag 值按 HTTP quoted-string 书写", () => {
    expect(toEtagValue("rev-1")).toBe('"rev-1"');
    expect(readEtagToken('"rev-1"')).toBe("rev-1");
    expect(readEtagToken('W/"rev-1"')).toBe("rev-1");
    expect(readEtagToken(null)).toBeNull();
    expect(readEtagToken("   ")).toBeNull();
    expect(readEtagToken('""')).toBeNull();
  });

  it("ETag 值不合法直接拒绝，避免响应头注入", () => {
    expect(() => toEtagValue("")).toThrow(TypeError);
    expect(() => toEtagValue('a"b')).toThrow(TypeError);
    expect(() => toEtagValue("a\r\nb")).toThrow(TypeError);
    expect(() => toEtagValue("含中文")).toThrow(TypeError);
  });
});

describe("If-None-Match 判定", () => {
  it("同 token 命中，不同 token 未命中", () => {
    expect(isNotModified('"rev-1"', "rev-1")).toBe(true);
    expect(isNotModified("rev-1", "rev-1")).toBe(true);
    expect(isNotModified('W/"rev-1"', "rev-1")).toBe(true);
    expect(isNotModified('"rev-0"', "rev-1")).toBe(false);
    expect(isNotModified(null, "rev-1")).toBe(false);
    expect(isNotModified("", "rev-1")).toBe(false);
  });

  it("通配与多值头", () => {
    expect(isNotModified("*", "rev-1")).toBe(true);
    expect(isNotModified('"rev-0", "rev-1"', "rev-1")).toBe(true);
    expect(isNotModified('"rev-0","rev-2"', "rev-1")).toBe(false);
  });

  it("状态码映射", () => {
    expect(publicPageStatus('"rev-1"', "rev-1")).toBe(304);
    expect(publicPageStatus('"rev-2"', "rev-1")).toBe(200);
    expect(publicPageStatus(null, "rev-1")).toBe(200);
  });
});

describe("权限数据不缓存", () => {
  it("权限响应带 no-store，且不产生 ETag", () => {
    const headers = privateNoStoreHeaders();
    expect(Object.keys(headers)).toEqual([CACHE_CONTROL_HEADER]);
    expect(headers[CACHE_CONTROL_HEADER]).toContain("no-store");
    expect(headers[CACHE_CONTROL_HEADER]).toContain("private");
    expect(headers[ETAG_HEADER]).toBeUndefined();
  });

  it("两类头不得混用", () => {
    const publicHeaders = publicPageHeaders("rev-1");
    const privateHeaders = privateNoStoreHeaders();
    expect(publicHeaders[CACHE_CONTROL_HEADER]).not.toContain("no-store");
    expect(privateHeaders[CACHE_CONTROL_HEADER]).not.toContain("must-revalidate");
  });
});
