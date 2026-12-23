import { describe, expect, it } from "vitest";
import {
  buildNavState,
  isPublicPage,
  type NavStateInput,
} from "../../../../app/features/auth/nav-state";

const input = (overrides: Partial<NavStateInput>): NavStateInput => ({
  status: "anonymous",
  pathname: "/my-projects",
  displayName: null,
  ...overrides,
});

describe("全局导航三态", () => {
  it("加载中不渲染任何会话入口，避免登录按钮闪烁", () => {
    const nav = buildNavState(input({ status: "loading" }));
    expect(nav).toEqual({
      showWorkspaceLinks: false,
      showWorkbench: false,
      showInvitations: false,
      showLogin: false,
      showRegister: false,
      showLogout: false,
      displayName: null,
    });
  });

  it("未登录只有登录与注册", () => {
    const nav = buildNavState(input({ status: "anonymous" }));
    expect(nav.showWorkspaceLinks).toBe(false);
    expect(nav.showWorkbench).toBe(false);
    expect(nav.showInvitations).toBe(false);
    expect(nav.showLogin).toBe(true);
    expect(nav.showRegister).toBe(true);
    expect(nav.showLogout).toBe(false);
    expect(nav.displayName).toBeNull();
  });

  it("已登录显示工作区入口、显示名与登出", () => {
    const nav = buildNavState(
      input({ status: "authenticated", pathname: "/my-projects", displayName: "作者甲" }),
    );
    expect(nav.showWorkspaceLinks).toBe(true);
    expect(nav.showWorkbench).toBe(true);
    expect(nav.showInvitations).toBe(true);
    expect(nav.showLogin).toBe(false);
    expect(nav.showRegister).toBe(false);
    expect(nav.showLogout).toBe(true);
    expect(nav.displayName).toBe("作者甲");
  });

  it("会话查询失败按未登录处理，保留登录与注册出口", () => {
    const nav = buildNavState(input({ status: "error" }));
    expect(nav.showLogin).toBe(true);
    expect(nav.showRegister).toBe(true);
    expect(nav.showLogout).toBe(false);
    expect(nav.showWorkspaceLinks).toBe(false);
    expect(nav.showWorkbench).toBe(false);
    expect(nav.showInvitations).toBe(false);
  });
});

describe("公开页不暴露内部入口", () => {
  it("/p/demo 隐藏我的项目、工作台、邀请与通知", () => {
    const nav = buildNavState(
      input({ status: "authenticated", pathname: "/p/demo", displayName: "作者甲" }),
    );
    expect(nav.showWorkspaceLinks).toBe(false);
    expect(nav.showWorkbench).toBe(false);
    expect(nav.showInvitations).toBe(false);
    expect(nav.showLogin).toBe(false);
    expect(nav.showRegister).toBe(false);
    expect(nav.displayName).toBe("作者甲");
  });

  it("未登录访问公开页只保留登录与注册", () => {
    const nav = buildNavState(input({ status: "anonymous", pathname: "/p/demo" }));
    expect(nav.showWorkspaceLinks).toBe(false);
    expect(nav.showWorkbench).toBe(false);
    expect(nav.showInvitations).toBe(false);
    expect(nav.showLogin).toBe(true);
    expect(nav.showRegister).toBe(true);
  });

  it("公开页前缀判定只吃 /p 与 /p/ 开头", () => {
    expect(isPublicPage("/p")).toBe(true);
    expect(isPublicPage("/p/demo")).toBe(true);
    expect(isPublicPage("/projects/demo")).toBe(false);
    expect(isPublicPage("/p-demo")).toBe(false);
    expect(isPublicPage("/my-projects")).toBe(false);
  });
});

describe("项目内页面不按角色裁剪入口", () => {
  it("已登录进入项目概览时工作区入口照常显示", () => {
    const nav = buildNavState(
      input({ status: "authenticated", pathname: "/projects/demo", displayName: "读者" }),
    );
    expect(nav.showWorkspaceLinks).toBe(true);
    expect(nav.showWorkbench).toBe(true);
    expect(nav.showInvitations).toBe(true);
    expect(nav.showLogout).toBe(true);
  });

  it("嵌套路由同样显示工作区入口", () => {
    const nav = buildNavState(
      input({
        status: "authenticated",
        pathname: "/projects/demo/mrs/mr-1/conflicts",
        displayName: "作者甲",
      }),
    );
    expect(nav.showWorkspaceLinks).toBe(true);
  });
});
