import { describe, expect, it } from "vitest";

import { DEFAULT_AUTH_CONFIG } from "@server/auth/config";
import { checkPasswordPolicy, countCodePoints } from "@server/auth/password";

// 02 §14.2：长度按码点计算，12–128；只校验长度与非法控制字符。
const passwordConfig = DEFAULT_AUTH_CONFIG.password;

describe("密码长度边界（02 §14.2）", () => {
  const cases: Array<[label: string, value: string, expected: string | null]> = [
    ["11 个码点", "a".repeat(11), "too_short"],
    ["12 个码点", "a".repeat(12), null],
    ["128 个码点", "a".repeat(128), null],
    ["129 个码点", "a".repeat(129), "too_long"],
    ["空串", "", "too_short"],
  ];

  for (const [label, value, expected] of cases) {
    it(`${label} → ${String(expected)}`, () => {
      expect(checkPasswordPolicy(value, passwordConfig)).toBe(expected);
    });
  }

  it("按码点而不是 UTF-16 长度计数：12 个 emoji 合法", () => {
    const emoji = "😀".repeat(12);

    expect(emoji.length).toBe(24);
    expect(countCodePoints(emoji)).toBe(12);
    expect(checkPasswordPolicy(emoji, passwordConfig)).toBeNull();
  });

  it("内部空白不裁剪：含空格但长度不足仍被拒", () => {
    expect(checkPasswordPolicy("abc def ", passwordConfig)).toBe("too_short");
    expect(checkPasswordPolicy("abc def ghi j", passwordConfig)).toBeNull();
  });

  it("不强制字符类别组合：全小写 12 码点通过", () => {
    expect(checkPasswordPolicy("aaaaaaaaaaaa", passwordConfig)).toBeNull();
  });
});

describe("密码控制字符（02 §14.2）", () => {
  const invalids = ["\n", "\t", "\u0000", "\u007f"];

  for (const control of invalids) {
    it(`含 ${JSON.stringify(control)} 被拒`, () => {
      expect(checkPasswordPolicy(`abcdefghijk${control}`, passwordConfig)).toBe(
        "control_character",
      );
    });
  }

  it("控制字符优先于长度判定，短串含控制字符也报 control_character", () => {
    expect(checkPasswordPolicy("ab\n", passwordConfig)).toBe("control_character");
  });
});
