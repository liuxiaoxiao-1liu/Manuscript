import { describe, expect, it } from "vitest";
import {
  MIN_PASSWORD_LENGTH,
  hasFieldErrors,
  validateLogin,
  validateRegister,
} from "../../../../app/features/auth/validation";

const VALID_PASSWORD = "a".repeat(MIN_PASSWORD_LENGTH);

describe("登录表单字段校验", () => {
  it("合法输入不产生字段错误", () => {
    const errors = validateLogin({ email: "author@example.com", password: VALID_PASSWORD });
    expect(errors).toEqual({});
    expect(hasFieldErrors(errors)).toBe(false);
  });

  it("密码长度边界：11 位报错，12 位通过", () => {
    expect(validateLogin({ email: "a@b.co", password: "a".repeat(11) }).password).toBe(
      "密码需 12 位以上",
    );
    expect(validateLogin({ email: "a@b.co", password: VALID_PASSWORD }).password).toBeUndefined();
  });

  it("邮箱格式非法时报错", () => {
    expect(validateLogin({ email: "not-an-email", password: VALID_PASSWORD }).email).toBe(
      "请输入有效的邮箱地址",
    );
  });
});

describe("注册表单字段校验", () => {
  it("显示名称为空时报错", () => {
    const errors = validateRegister({
      email: "author@example.com",
      password: VALID_PASSWORD,
      display_name: "   ",
    });
    expect(errors.display_name).toBe("请填写显示名称");
    expect(hasFieldErrors(errors)).toBe(true);
  });

  it("三个字段都合法时无错误", () => {
    const errors = validateRegister({
      email: "author@example.com",
      password: VALID_PASSWORD,
      display_name: "作者甲",
    });
    expect(errors).toEqual({});
  });
});
