import { describe, expect, it } from "vitest";

import { ERROR_CODES, HttpBoundaryError } from "@server/http";
import { SNAPSHOT_TOKEN_TTL_MS, createSnapshotTokenCodec } from "@server/services";

const SECRET = "unit-test-secret-at-least-32-characters";
const NOW = new Date("2026-12-15T00:00:00.000Z");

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

describe("snapshot_token 签名令牌（02 §10、03 §5）", () => {
  it("签发后可在同一 scope / userId / 时间窗口内校验通过", () => {
    const codec = createSnapshotTokenCodec(SECRET);
    const token = codec.issue("mr_list:project-1", "user-1", NOW);
    const payload = codec.verify(token, { scope: "mr_list:project-1", userId: "user-1" }, NOW);

    expect(payload).toEqual({
      scope: "mr_list:project-1",
      userId: "user-1",
      issuedAt: NOW.getTime(),
    });
    expect(token).not.toContain("user-1");
  });

  it("篡改签名被拒绝，业务码 invalid_cursor", () => {
    const codec = createSnapshotTokenCodec(SECRET);
    const token = codec.issue("notifications", "user-1", NOW);
    const tampered = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;

    expect(
      codeOf(() => codec.verify(tampered, { scope: "notifications", userId: "user-1" }, NOW)),
    ).toBe(ERROR_CODES.invalid_cursor);
  });

  it("篡改载荷（保留原签名）被拒绝", () => {
    const codec = createSnapshotTokenCodec(SECRET);
    const token = codec.issue("notifications", "user-1", NOW);
    const signature = token.split(".")[1] ?? "";
    const forgedBody = Buffer.from(
      JSON.stringify({ s: "notifications", u: "user-2", t: NOW.getTime() }),
      "utf8",
    ).toString("base64url");

    expect(
      codeOf(() =>
        codec.verify(
          `${forgedBody}.${signature}`,
          { scope: "notifications", userId: "user-2" },
          NOW,
        ),
      ),
    ).toBe(ERROR_CODES.invalid_cursor);
  });

  it("跨列表换用（scope 不符）与跨身份换用（userId 不符）都被拒绝", () => {
    const codec = createSnapshotTokenCodec(SECRET);
    const token = codec.issue("mr_list:project-1", "user-1", NOW);

    expect(
      codeOf(() => codec.verify(token, { scope: "mr_list:project-2", userId: "user-1" }, NOW)),
    ).toBe(ERROR_CODES.invalid_cursor);
    expect(
      codeOf(() => codec.verify(token, { scope: "mr_list:project-1", userId: "user-2" }, NOW)),
    ).toBe(ERROR_CODES.invalid_cursor);
  });

  it("满 15 分钟仍有效，超过 1 毫秒即过期", () => {
    const codec = createSnapshotTokenCodec(SECRET);
    const token = codec.issue("notifications", "user-1", NOW);
    const atBoundary = new Date(NOW.getTime() + SNAPSHOT_TOKEN_TTL_MS);
    const justExpired = new Date(NOW.getTime() + SNAPSHOT_TOKEN_TTL_MS + 1);

    expect(
      codec.verify(token, { scope: "notifications", userId: "user-1" }, atBoundary).issuedAt,
    ).toBe(NOW.getTime());
    expect(
      codeOf(() => codec.verify(token, { scope: "notifications", userId: "user-1" }, justExpired)),
    ).toBe(ERROR_CODES.invalid_cursor);
  });

  it("签发时间超前于当前时间超过容差时被拒绝", () => {
    const codec = createSnapshotTokenCodec(SECRET);
    const token = codec.issue("notifications", "user-1", NOW);
    const earlier = new Date(NOW.getTime() - 120_000);

    expect(
      codeOf(() => codec.verify(token, { scope: "notifications", userId: "user-1" }, earlier)),
    ).toBe(ERROR_CODES.invalid_cursor);
  });

  it("结构非法（段数、长度、非 base64url）一律 invalid_cursor", () => {
    const codec = createSnapshotTokenCodec(SECRET);
    const expected = { scope: "notifications", userId: "user-1" };

    for (const token of ["", "abc", "a.b.c", "!!!.###", "a".repeat(600)]) {
      expect(codeOf(() => codec.verify(token, expected, NOW))).toBe(ERROR_CODES.invalid_cursor);
    }
  });

  it("密钥不足 32 字符直接拒绝装配", () => {
    expect(() => createSnapshotTokenCodec("too-short")).toThrow(RangeError);
  });
});
