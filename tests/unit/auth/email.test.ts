import { describe, expect, it } from "vitest";

import {
  MAX_EMAIL_LENGTH,
  displayNameFromEmail,
  isValidNormalizedEmail,
  normalizeEmail,
} from "@server/auth/email";

// 01 §7、02 §14.1：去首尾空白并转小写后写入 email_normalized，并作为唯一键与登录查询条件。
describe("邮箱规范化（01 §7、02 §14.1）", () => {
  it("去首尾空白并转小写", () => {
    expect(normalizeEmail("  Someone@Example.TEST  ")).toBe("someone@example.test");
  });

  it("幂等：再归一化一次结果不变", () => {
    const once = normalizeEmail(" SOMEONE@Example.Test ");
    expect(normalizeEmail(once)).toBe(once);
  });

  it("不裁剪内部空白（内部空白视为非法形状）", () => {
    expect(normalizeEmail("some one@example.test")).toBe("some one@example.test");
    expect(isValidNormalizedEmail(normalizeEmail("some one@example.test"))).toBe(false);
  });
});

describe("邮箱形状校验（最小形状，见交付说明）", () => {
  const valid = ["a@b.co", "first.last@example.test", "user+tag@example.test"];

  for (const email of valid) {
    it(`${email} 合法`, () => {
      expect(isValidNormalizedEmail(email)).toBe(true);
    });
  }

  const invalid = ["", "no-at-sign", "@example.test", "a@@b.co", "a@b", "a@."];

  for (const email of invalid) {
    it(`${JSON.stringify(email)} 非法`, () => {
      expect(isValidNormalizedEmail(email)).toBe(false);
    });
  }

  it(`超过 ${MAX_EMAIL_LENGTH} 字符非法`, () => {
    const long = `${"a".repeat(MAX_EMAIL_LENGTH)}@example.test`;
    expect(isValidNormalizedEmail(long)).toBe(false);
  });
});

describe("注册时的显示名兜底（待定口径，见交付说明）", () => {
  it("取邮箱本地部分", () => {
    expect(displayNameFromEmail("someone@example.test")).toBe("someone");
  });

  it("没有 @ 时原样返回", () => {
    expect(displayNameFromEmail("someone")).toBe("someone");
  });
});
