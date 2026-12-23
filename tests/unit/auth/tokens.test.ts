import { describe, expect, it } from "vitest";

import {
  TOKEN_BYTES,
  generateToken,
  generateTokenWithDigest,
  matchesDigest,
  sha256Hex,
  timingSafeDigestEqual,
} from "@server/auth/tokens";

// 02 §14.3：令牌 ≥ 128 bit CSPRNG，Base64URL 编码；服务端只存 token_hash。
describe("会话 / CSRF 令牌生成（02 §14.3、§14.4）", () => {
  it("256 bit 熵：编码后 43 个字符，解码回 32 字节", () => {
    const token = generateToken();

    expect(TOKEN_BYTES).toBe(32);
    expect(token.length).toBe(43);
    expect(Buffer.from(token, "base64url").length).toBe(32);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("不可预测：连续生成 2000 个令牌无重复", () => {
    const tokens = new Set(Array.from({ length: 2000 }, () => generateToken()));

    expect(tokens.size).toBe(2000);
  });

  it("不足 128 bit 的长度被拒绝", () => {
    expect(() => generateToken(8)).toThrow(/128 bit/);
  });

  it("摘要就是 SHA-256 十六进制，且不含明文令牌", () => {
    const { token, digest } = generateTokenWithDigest();

    expect(digest).toBe(sha256Hex(token));
    expect(digest).toHaveLength(64);
    expect(digest).not.toContain(token);
    expect(digest === token).toBe(false);
  });
});

describe("摘要比较（恒定时间）", () => {
  it("匹配返回 true，不匹配返回 false", () => {
    const { token, digest } = generateTokenWithDigest();

    expect(matchesDigest(digest, token)).toBe(true);
    expect(matchesDigest(digest, `${token}x`)).toBe(false);
  });

  it("比较对象是定长摘要：无论输入多长，比较器都拿到 32 字节缓冲区", () => {
    const { token, digest } = generateTokenWithDigest();
    const lengths: number[] = [];
    const compare = (expected: Buffer, presented: Buffer): boolean => {
      lengths.push(expected.length, presented.length);
      return expected.equals(presented);
    };

    matchesDigest(digest, token, compare);
    matchesDigest(digest, "x".repeat(4096), compare);

    expect(lengths).toEqual([32, 32, 32, 32]);
  });

  it("摘要格式非法时不进入比较，直接返回 false", () => {
    let called = false;
    const compare = (): boolean => {
      called = true;
      return true;
    };

    expect(timingSafeDigestEqual("not-hex", sha256Hex("a"), compare)).toBe(false);
    expect(timingSafeDigestEqual(sha256Hex("a"), "abc", compare)).toBe(false);
    expect(called).toBe(false);
  });
});
