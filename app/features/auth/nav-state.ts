// 全局导航的显隐判定。只用会话状态与路径前缀，不读取任何项目角色（03-frontend §1）。
export type NavStatus = "loading" | "authenticated" | "anonymous" | "error";

export interface NavStateInput {
  status: NavStatus;
  pathname: string;
  displayName?: string | null | undefined;
}

export interface NavState {
  showWorkspaceLinks: boolean;
  showWorkbench: boolean;
  showInvitations: boolean;
  showLogin: boolean;
  showRegister: boolean;
  showLogout: boolean;
  displayName: string | null;
}

export const PUBLIC_PAGE_PATH = "/p";

/** 公开页不暴露任何站内工作区入口（03-frontend §1、04-uiux §5）。 */
export const isPublicPage = (pathname: string): boolean =>
  pathname === PUBLIC_PAGE_PATH || pathname.startsWith(`${PUBLIC_PAGE_PATH}/`);

export const buildNavState = ({ status, pathname, displayName }: NavStateInput): NavState => {
  const authenticated = status === "authenticated";
  // 加载中不渲染任何会话入口，避免先闪一下「登录」再变成用户名（04-uiux §3.4 一致性要求）。
  const settled = status !== "loading";
  const publicPage = isPublicPage(pathname);
  // 工作区入口显隐只看会话状态与路径，不读取任何项目角色（03-frontend §1）。
  const workspaceVisible = authenticated && !publicPage;

  return {
    showWorkspaceLinks: workspaceVisible,
    showWorkbench: workspaceVisible,
    showInvitations: workspaceVisible,
    showLogin: settled && !authenticated,
    showRegister: settled && !authenticated,
    showLogout: authenticated,
    // 公开页保留站点标识与会话入口，但不展示内部入口；显示名本身不是项目信息。
    displayName: authenticated ? (displayName ?? null) : null,
  };
};
