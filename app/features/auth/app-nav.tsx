"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../shared/api/client";
import { Button } from "../../shared/ui/button";
import { ErrorNotice } from "../../shared/ui/error-notice";
import { logout, permissionTracker } from "./api";
import { buildNavState } from "./nav-state";
import { useSession } from "./use-session";

const LINK_CLASSES =
  "rounded text-body-md text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

const BRAND_CLASSES =
  "font-serif text-title-md text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

/**
 * 全局会话入口。只回答「我是谁」：未登录给登录/注册，已登录给显示名与登出；
 * 不依据项目角色隐藏或显示任何项目内入口（03-frontend §1、§6）。
 */
export function AppNav() {
  const pathname = usePathname();
  const router = useRouter();
  const { status, session, refresh, signOut } = useSession();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const refreshedFor = useRef<string | null>(null);

  // 权限版本变化后丢弃当前页数据并重新拉取（03-frontend §6）。
  useEffect(() => permissionTracker.subscribe(() => router.refresh()), [router]);

  // 布局在路由切换时保持挂载，登录/登出后需要重新取一次会话，否则导航停留在旧状态。
  useEffect(() => {
    if (refreshedFor.current === pathname) return;
    refreshedFor.current = pathname;
    if (status === "loading") return;
    refresh();
  }, [pathname, refresh, status]);

  const nav = buildNavState({
    status,
    pathname: pathname ?? "/",
    displayName: session?.display_name,
  });

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setError(null);
    try {
      await logout();
      signOut();
      router.push("/login");
    } catch (cause) {
      // logout 内部已在 finally 清空本地 CSRF；失败时不假装已退出，原位提示（04-uiux §3.4）。
      if (!(cause instanceof ApiError)) throw cause;
      setError(cause);
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <header className="border-b border-outline-variant bg-surface-container-lowest backdrop-blur-md">
      <nav
        aria-label="站点导航"
        className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-sm px-margin py-sm"
      >
        <Link href="/" className={BRAND_CLASSES}>
          Manuscript
        </Link>
        <div className="flex flex-wrap items-center gap-sm">
          {nav.showWorkspaceLinks ? (
            <Link href="/my-projects" className={LINK_CLASSES}>
              我的项目
            </Link>
          ) : null}
          {nav.showWorkbench ? (
            <Link href="/workbench" className={LINK_CLASSES}>
              工作台
            </Link>
          ) : null}
          {nav.showInvitations ? (
            <Link href="/invitations" className={LINK_CLASSES}>
              邀请
            </Link>
          ) : null}
          {nav.showWorkspaceLinks ? (
            <Link href="/notifications" className={LINK_CLASSES}>
              通知
            </Link>
          ) : null}
          {nav.displayName === null ? null : (
            <span className="text-body-sm text-on-surface-variant">{nav.displayName}</span>
          )}
          {nav.showLogin ? (
            <Link href="/login" className={LINK_CLASSES}>
              登录
            </Link>
          ) : null}
          {nav.showRegister ? (
            <Link href="/register" className={LINK_CLASSES}>
              注册
            </Link>
          ) : null}
          {nav.showLogout ? (
            <Button variant="secondary" size="sm" onClick={handleSignOut} disabled={signingOut}>
              {signingOut ? "正在退出…" : "登出"}
            </Button>
          ) : null}
        </div>
      </nav>
      {error === null ? null : (
        <div className="mx-auto w-full max-w-5xl px-margin pb-sm">
          <ErrorNotice code={error.code} requestId={error.requestId} />
        </div>
      )}
    </header>
  );
}
