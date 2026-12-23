import { describe, expect, it } from "vitest";

import { checkCsrf, createCsrfToken } from "@server/auth/csrf";
import { FORBIDDEN } from "@server/repositories";

// 02 §14.4：一会话一令牌，服务端只存哈希；缺失或不匹配一律 403 forbidden。
describe("CSRF 令牌（02 §14.4）", () => {
  it("令牌 256 bit，落库值是它的 SHA-256 摘要", () => {
    const { token, digest } = createCsrfToken();

    expect(Buffer.from(token, "base64url").length).toBe(32);
    expect(digest).toHaveLength(64);
    expect(digest).not.toBe(token);
  });

  it("每次生成都不同（一会话一令牌，不复用）", () => {
    const tokens = new Set(Array.from({ length: 100 }, () => createCsrfToken().token));

    expect(tokens.size).toBe(100);
  });
});

describe("CSRF 校验（02 §14.4）", () => {
  const { token, digest } = createCsrfToken();

  it("正确令牌通过", () => {
    expect(checkCsrf(digest, token)).toEqual({ ok: true });
  });

  it("不匹配返回 forbidden", () => {
    expect(checkCsrf(digest, createCsrfToken().token)).toEqual({ ok: false, code: FORBIDDEN });
  });

  it("缺失（undefined / null / 空串）返回 forbidden，且与不匹配同形", () => {
    const missing = checkCsrf(digest, undefined);
    const nullish = checkCsrf(digest, null);
    const empty = checkCsrf(digest, "");
    const mismatch = checkCsrf(digest, "x");

    expect(missing).toEqual(mismatch);
    expect(nullish).toEqual(mismatch);
    expect(empty).toEqual(mismatch);
    expect(missing).toEqual({ ok: false, code: FORBIDDEN });
  });

  it("恒定时间比较：长短输入都按 32 字节摘要交给比较器", () => {
    const bufferLengths: number[] = [];
    const compare = (expected: Buffer, presented: Buffer): boolean => {
      bufferLengths.push(expected.length, presented.length);
      return expected.equals(presented);
    };

    checkCsrf(digest, token, compare);
    checkCsrf(digest, "short", compare);
    checkCsrf(digest, "y".repeat(10_000), compare);

    expect(bufferLengths).toEqual([32, 32, 32, 32, 32, 32]);
  });
});
