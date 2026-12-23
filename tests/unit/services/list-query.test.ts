import { describe, expect, it } from "vitest";

import { ERROR_CODES, HttpBoundaryError, createCursorCodec } from "@server/http";
import { normalizePageSize, resolvePageQuery } from "@server/services";

const SECRET = "unit-test-cursor-secret-at-least-32-ch";
const NOW = new Date("2026-12-15T00:00:00.000Z");
const CONTEXT = { scope: "mr_list:project-1", userId: "user-1", secret: SECRET, now: NOW };

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof HttpBoundaryError) {
      return error.code;
    }
    throw error;
  }
  throw new Error("期望抛出 HttpBoundaryError，但调用没有报错");
}

describe("列表查询解析（02 §10、03 §5）", () => {
  it("page_size 缺省取 20，上限 100", () => {
    expect(normalizePageSize(undefined)).toBe(20);
    expect(normalizePageSize(null)).toBe(20);
    expect(normalizePageSize("")).toBe(20);
    expect(normalizePageSize("100")).toBe(100);
    expect(normalizePageSize(7)).toBe(7);
  });

  it("page_size 超上限返 page_size_exceeded，非法值返 invalid_request", () => {
    expect(codeOf(() => normalizePageSize("101"))).toBe(ERROR_CODES.page_size_exceeded);
    expect(codeOf(() => normalizePageSize(101))).toBe(ERROR_CODES.page_size_exceeded);
    expect(codeOf(() => normalizePageSize("0"))).toBe(ERROR_CODES.invalid_request);
    expect(codeOf(() => normalizePageSize("1.5"))).toBe(ERROR_CODES.invalid_request);
    expect(codeOf(() => normalizePageSize("1e2"))).toBe(ERROR_CODES.invalid_request);
    expect(codeOf(() => normalizePageSize(1.5))).toBe(ERROR_CODES.invalid_request);
  });

  it("首次请求签发 snapshot_token，翻页返回同一令牌", () => {
    const first = resolvePageQuery({ page_size: "2" }, CONTEXT);
    expect(first.cursor).toBeNull();
    expect(first.pageSize).toBe(2);
    expect(first.snapshotToken).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

    const cursor = createCursorCodec(SECRET).encode({
      sortKey: "2026-12-15T00:00:00.000001Z",
      id: "mr-1",
    });
    const second = resolvePageQuery(
      { cursor, snapshot_token: first.snapshotToken, page_size: "2" },
      CONTEXT,
    );
    expect(second.cursor).toEqual({ sortKey: "2026-12-15T00:00:00.000001Z", id: "mr-1" });
    expect(second.snapshotToken).toBe(first.snapshotToken);
  });

  it("带游标却不带 snapshot_token 视为翻页参数不合法（invalid_cursor）", () => {
    const cursor = createCursorCodec(SECRET).encode({
      sortKey: "2026-12-15T00:00:00.000001Z",
      id: "mr-1",
    });
    expect(codeOf(() => resolvePageQuery({ cursor }, CONTEXT))).toBe(ERROR_CODES.invalid_cursor);
  });

  it("游标签名被篡改返 invalid_cursor", () => {
    const cursor = createCursorCodec(SECRET).encode({
      sortKey: "2026-12-15T00:00:00.000001Z",
      id: "mr-1",
    });
    const first = resolvePageQuery({}, CONTEXT);
    const tampered = `${cursor.slice(0, -1)}${cursor.endsWith("A") ? "B" : "A"}`;

    expect(
      codeOf(() =>
        resolvePageQuery({ cursor: tampered, snapshot_token: first.snapshotToken }, CONTEXT),
      ),
    ).toBe(ERROR_CODES.invalid_cursor);
  });

  it("snapshot_token 过期或跨 scope 使用返 invalid_cursor", () => {
    const first = resolvePageQuery({}, CONTEXT);
    const cursor = createCursorCodec(SECRET).encode({
      sortKey: "2026-12-15T00:00:00.000001Z",
      id: "mr-1",
    });
    const later = new Date(NOW.getTime() + 16 * 60 * 1000);

    expect(
      codeOf(() =>
        resolvePageQuery(
          { cursor, snapshot_token: first.snapshotToken },
          { ...CONTEXT, now: later },
        ),
      ),
    ).toBe(ERROR_CODES.invalid_cursor);
    expect(
      codeOf(() =>
        resolvePageQuery(
          { cursor, snapshot_token: first.snapshotToken },
          { ...CONTEXT, scope: "mr_list:project-2" },
        ),
      ),
    ).toBe(ERROR_CODES.invalid_cursor);
  });
});
