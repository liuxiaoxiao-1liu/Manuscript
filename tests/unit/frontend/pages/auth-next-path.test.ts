import { describe, expect, it } from "vitest";
import { DEFAULT_AUTH_NEXT, resolveNextPath } from "../../../../app/features/auth/next-path";

describe("登录后回跳路径白名单", () => {
  it("接受站内相对路径", () => {
    expect(resolveNextPath("/projects/a")).toBe("/projects/a");
    expect(resolveNextPath("/projects/a/mrs/mr-1?tab=rounds")).toBe(
      "/projects/a/mrs/mr-1?tab=rounds",
    );
  });

  it("拒绝协议相对地址，回我的项目", () => {
    expect(resolveNextPath("//evil.com")).toBe(DEFAULT_AUTH_NEXT);
    expect(resolveNextPath("//evil.com/path")).toBe(DEFAULT_AUTH_NEXT);
  });

  it("拒绝带协议的绝对地址与伪协议", () => {
    expect(resolveNextPath("https://evil.com")).toBe(DEFAULT_AUTH_NEXT);
    expect(resolveNextPath("javascript:alert(1)")).toBe(DEFAULT_AUTH_NEXT);
    expect(resolveNextPath("data:text/html,<script>alert(1)</script>")).toBe(DEFAULT_AUTH_NEXT);
  });

  it("拒绝反斜杠变体（浏览器会把 /\\ 当成 //）", () => {
    expect(resolveNextPath("/\\evil.com")).toBe(DEFAULT_AUTH_NEXT);
    expect(resolveNextPath("/projects\\a")).toBe(DEFAULT_AUTH_NEXT);
  });

  it("空值与纯空白回我的项目", () => {
    expect(resolveNextPath("")).toBe(DEFAULT_AUTH_NEXT);
    expect(resolveNextPath("   ")).toBe(DEFAULT_AUTH_NEXT);
    expect(resolveNextPath(null)).toBe(DEFAULT_AUTH_NEXT);
    expect(resolveNextPath(undefined)).toBe(DEFAULT_AUTH_NEXT);
  });

  it("拒绝含控制字符的值", () => {
    expect(resolveNextPath("/projects/a\nb")).toBe(DEFAULT_AUTH_NEXT);
    expect(resolveNextPath("/projects/a\u0000")).toBe(DEFAULT_AUTH_NEXT);
  });
});
