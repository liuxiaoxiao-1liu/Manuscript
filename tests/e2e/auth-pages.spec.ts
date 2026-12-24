import { expect, test } from "@playwright/test";

test.describe("认证页浏览器冒烟", () => {
  test("登录页渲染标题、字段标签与提交按钮", async ({ page }) => {
    await page.goto("/login");

    await expect(page.getByRole("heading", { name: "登录", exact: true })).toBeVisible();
    await expect(page.getByLabel("邮箱")).toBeVisible();
    await expect(page.getByLabel("密码")).toBeVisible();
    await expect(page.getByRole("button", { name: "登录", exact: true })).toBeEnabled();
  });

  test("登录页空提交给出字段级校验提示", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: "登录", exact: true }).click();

    await expect(page.getByText("请输入有效的邮箱地址")).toBeVisible();
    await expect(page.getByText("密码需 12 位以上")).toBeVisible();
    await expect(page.getByLabel("邮箱")).toHaveAttribute("aria-invalid", "true");
  });

  test("注册页校验邮箱、密码长度与显示名称", async ({ page }) => {
    await page.goto("/register");
    await page.getByLabel("邮箱").fill("not-an-email");
    await page.getByLabel("密码").fill("short");
    await page.getByRole("button", { name: "注册", exact: true }).click();

    await expect(page.getByText("请输入有效的邮箱地址")).toBeVisible();
    await expect(page.getByText("密码需 12 位以上")).toBeVisible();
    await expect(page.getByText("请填写显示名称")).toBeVisible();
  });

  test("登录页可跳转到注册页并保留 next 路径", async ({ page }) => {
    await page.goto("/login?next=/workbench");
    await page.getByRole("main").getByRole("link", { name: "注册" }).click();

    await expect(page).toHaveURL(/\/register\?next=%2Fworkbench$/);
    await expect(page.getByRole("heading", { name: "注册", exact: true })).toBeVisible();
  });
});
