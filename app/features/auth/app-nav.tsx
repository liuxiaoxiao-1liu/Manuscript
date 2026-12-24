"use client";

import type { ProjectOverview, NotificationList } from "../../shared/api/types";
import type { ProjectRole } from "@contracts/enums";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { ApiError, apiFetch } from "../../shared/api/client";
import { Avatar } from "../../shared/ui/avatar";
import { Button } from "../../shared/ui/button";
import { cx } from "../../shared/ui/cx";
import { ErrorNotice } from "../../shared/ui/error-notice";
import { Logo } from "../../shared/ui/logo";
import { logout, permissionTracker, SESSION_CHANGED_EVENT_NAME } from "./api";
import { buildNavState, isPublicPage } from "./nav-state";
import { useSession } from "./use-session";

const AUTH_BARE_PATHS = new Set(["/", "/login", "/register"]);

/** 登录/注册/公开页/邀请兑换页自带页头，不套工作区壳层（03-frontend §4.2）。 */
function isBarePath(pathname: string): boolean {
  if (AUTH_BARE_PATHS.has(pathname) || isPublicPage(pathname)) return true;
  return /^\/invitations\/[^/]+$/.test(pathname);
}

function projectSlugFromPath(pathname: string): string | null {
  const match = /^\/projects\/([^/]+)(?:\/|$)/.exec(pathname);
  const raw = match?.[1];
  if (raw === undefined || raw === "new") return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

async function performSignOut(input: {
  readonly signingOut: boolean;
  readonly router: ReturnType<typeof useRouter>;
  readonly signOut: () => void;
  readonly setSigningOut: (value: boolean) => void;
  readonly setError: (error: ApiError | null) => void;
}): Promise<void> {
  if (input.signingOut) return;
  input.setSigningOut(true);
  input.setError(null);
  try {
    await logout();
    permissionTracker.reset();
    input.signOut();
    input.router.push("/login");
  } catch (cause) {
    // logout 内部已在 finally 清空本地 CSRF；失败时不假装已退出，原位提示（04-uiux §3.4）。
    if (!(cause instanceof ApiError)) throw cause;
    input.setError(cause);
  } finally {
    input.setSigningOut(false);
  }
}

type IconName =
  | "projects"
  | "workbench"
  | "notifications"
  | "invitations"
  | "overview"
  | "requests"
  | "branches"
  | "members"
  | "settings"
  | "search"
  | "bell"
  | "help";

const ICON_PATHS: Record<IconName, string> = {
  projects:
    "M3 6.5A1.5 1.5 0 0 1 4.5 5h3.2l1.4 1.6h4.4A1.5 1.5 0 0 1 15 8.1v6.4A1.5 1.5 0 0 1 13.5 16h-9A1.5 1.5 0 0 1 3 14.5z",
  workbench:
    "M6 3.5h6a1 1 0 0 1 1 1V6h1.5A1.5 1.5 0 0 1 16 7.5v7A1.5 1.5 0 0 1 14.5 16h-11A1.5 1.5 0 0 1 2 14.5v-7A1.5 1.5 0 0 1 3.5 6H5V4.5a1 1 0 0 1 1-1zm0 2.5h6V5H6zM8.4 12.2l3-2.7-3-2.6v5.3z",
  notifications:
    "M10.7 14.5a2.7 2.7 0 0 1-5.4 0zM8 3a4.5 4.5 0 0 0-4.5 4.5v2.2L2 12.4V14h12v-1.6l-1.5-2.7V7.5A4.5 4.5 0 0 0 8 3z",
  invitations:
    "M2.5 5.5A1.5 1.5 0 0 1 4 4h8a1.5 1.5 0 0 1 1.5 1.5v.4L8 9.6 2.5 5.9zM2.5 7.7l5.5 3.5 5.5-3.5v4.3A1.5 1.5 0 0 1 12 13.5H4A1.5 1.5 0 0 1 2.5 12z",
  overview: "M2.5 3.5h5v5h-5zM8.5 3.5h5v5h-5zM2.5 9.5h5v4h-5zM8.5 9.5h5v4h-5z",
  requests:
    "M4 3v9.5A1.5 1.5 0 0 0 5.5 14H8M4 3h4M10.5 5.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM10.5 10.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM8 14h.5",
  branches:
    "M5 4v8.5M11 7.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5 16a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM11 7.5v1A2.5 2.5 0 0 1 8.5 11H7a2 2 0 0 0-2 2",
  members:
    "M6.5 8.5a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4zM11 8.2a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM2.5 13.4c0-1.9 1.8-3.1 4-3.1s4 1.2 4 3.1v.8h-8zM11 11.2c1.8.1 3.2 1 3.2 2.4v.6H13",
  settings:
    "M8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM13.2 9.2l1.3.5-.7 1.9-1.4-.3a5 5 0 0 1-.9 1l.5 1.4-1.6 1.1-1-1a5 5 0 0 1-1.3.2l-.6 1.4H6l-.3-1.5a5 5 0 0 1-1.2-.6l-1.3.7-1-1.6 1-1a5 5 0 0 1 0-1.4l-1-1 1-1.6 1.3.7a5 5 0 0 1 1.2-.6L6 4.3h1.8l.5 1.4a5 5 0 0 1 1.4.2l1-1 1.6 1.1-.5 1.4a5 5 0 0 1 .9 1z",
  search: "M7 12.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM11 11l3.5 3.5",
  bell: "M10.8 14a2.8 2.8 0 0 1-5.6 0zM8 2.5A4.5 4.5 0 0 0 3.5 7v2.3L2 12v1.5h12V12l-1.5-2.7V7A4.5 4.5 0 0 0 8 2.5z",
  help: "M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM6.4 6.3a1.7 1.7 0 1 1 3.2.6c-.4.9-1.6 1.2-1.6 2.3M8 11.4v.2",
};

function NavIcon({ name }: { readonly name: IconName }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="h-[15px] w-[15px] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

function SidebarLink({
  href,
  icon,
  label,
  active,
  badge,
}: {
  readonly href: string;
  readonly icon: IconName;
  readonly label: string;
  readonly active: boolean;
  readonly badge?: number | undefined;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cx(
        "relative flex items-center gap-2.5 rounded-[10px] border px-2.5 py-2 text-body-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        active
          ? "border-outline-variant bg-white/[0.10] font-semibold text-on-surface"
          : "border-transparent font-normal text-on-surface-secondary hover:bg-white/[0.07] hover:text-on-surface",
      )}
    >
      {active ? (
        <span
          aria-hidden="true"
          className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-primary"
        />
      ) : null}
      <NavIcon name={icon} />
      <span className="flex-1 truncate">{label}</span>
      {badge === undefined || badge <= 0 ? null : (
        <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand px-1.5 text-[10px] font-semibold leading-none text-on-surface">
          {badge}
        </span>
      )}
    </Link>
  );
}

interface ProjectNavState {
  name: string;
  roles: ProjectRole[];
}

interface ProjectNavSnapshot {
  key: string;
  state: ProjectNavState | null;
}

function useProjectNavState(slug: string | null, authenticated: boolean, tick: number) {
  const key = slug === null || !authenticated ? null : `${slug}:${tick}`;
  const [snapshot, setSnapshot] = useState<ProjectNavSnapshot | null>(null);
  useEffect(() => {
    if (slug === null || !authenticated) return;
    const requestKey = `${slug}:${tick}`;
    let cancelled = false;
    // 侧栏当前项目入口只依据概览响应的 viewer_roles，不缓存权限（03-frontend §4.2）。
    apiFetch<ProjectOverview>(`/api/projects/${encodeURIComponent(slug)}`)
      .then((overview) => {
        if (!cancelled) {
          setSnapshot({
            key: requestKey,
            state: { name: overview.name, roles: overview.viewer_roles },
          });
        }
      })
      .catch(() => {
        if (!cancelled) setSnapshot({ key: requestKey, state: null });
      });
    return () => {
      cancelled = true;
    };
  }, [slug, authenticated, tick]);
  if (key === null || snapshot === null || snapshot.key !== key) return null;
  return snapshot.state;
}

interface UnreadSnapshot {
  key: string;
  count: number;
}

function useUnreadCount(authenticated: boolean, pathname: string, tick: number): number {
  const key = `${pathname}:${tick}`;
  const [snapshot, setSnapshot] = useState<UnreadSnapshot | null>(null);
  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;
    apiFetch<NotificationList>("/api/notifications?page_size=1")
      .then((list) => {
        if (!cancelled) setSnapshot({ key, count: list.unread_count });
      })
      .catch(() => {
        if (!cancelled) setSnapshot({ key, count: 0 });
      });
    return () => {
      cancelled = true;
    };
  }, [authenticated, pathname, tick, key]);
  if (!authenticated || snapshot === null || snapshot.key !== key) return 0;
  return snapshot.count;
}

function useBreadcrumb(
  pathname: string,
  project: ProjectNavState | null,
  slug: string | null,
): string {
  return useMemo(() => {
    const projectLabel = project?.name ?? (slug === null ? null : slug);
    if (pathname === "/my-projects") return "工作台 / 我的项目";
    if (pathname === "/workbench") return "工作台 / 审稿工作台";
    if (pathname === "/notifications") return "工作台 / 通知中心";
    if (pathname === "/invitations") return "工作台 / 收到的邀请";
    if (pathname === "/projects/new") return "我的项目 / 新建项目";
    if (projectLabel === null) return "工作台";
    const rest = pathname.slice(`/projects/${slug ?? ""}`.length);
    if (rest === "" || rest === "/") return `我的项目 / ${projectLabel}`;
    if (rest === "/merge-requests") return `${projectLabel} / 合并请求`;
    if (rest === "/merge-requests/new") return `${projectLabel} / 合并请求 / 新建`;
    if (rest === "/branches") return `${projectLabel} / 分支`;
    if (rest.startsWith("/branches/")) return `${projectLabel} / 分支 / 编辑器`;
    if (/^\/mrs\/[^/]+$/.test(rest)) {
      const mrId = rest.split("/")[2] ?? "";
      return `${projectLabel} / 合并请求 / #${mrId}`;
    }
    if (/^\/mrs\/[^/]+\/conflicts$/.test(rest)) {
      const mrId = rest.split("/")[2] ?? "";
      return `${projectLabel} / 合并请求 / #${mrId} / 冲突`;
    }
    if (/^\/mrs\/[^/]+\/rounds$/.test(rest)) {
      const mrId = rest.split("/")[2] ?? "";
      return `${projectLabel} / 合并请求 / #${mrId} / 轮次`;
    }
    if (rest === "/members") return `${projectLabel} / 成员与邀请`;
    if (rest === "/settings") return `${projectLabel} / 设置`;
    return `我的项目 / ${projectLabel}`;
  }, [pathname, project, slug]);
}

function TopbarSearch({ projectSlug }: { readonly projectSlug: string | null }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <form
      role="search"
      className="relative hidden w-[260px] lg:block"
      onSubmit={(event) => {
        event.preventDefault();
        const trimmed = query.trim();
        const suffix = trimmed.length > 0 ? `?q=${encodeURIComponent(trimmed)}` : "";
        if (projectSlug !== null) {
          router.push(`/projects/${encodeURIComponent(projectSlug)}${suffix}#project-search`);
        } else {
          router.push(`/my-projects${suffix}#projects-search`);
        }
      }}
    >
      <input
        ref={inputRef}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        aria-label="搜索项目、合并请求"
        placeholder="搜索项目、合并请求…"
        className="h-9 w-full rounded border border-outline-variant bg-white/[0.09] pl-8 pr-10 text-[12px] text-on-surface outline-none backdrop-blur-sm placeholder:text-on-surface-subtle focus-visible:border-outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-subtle"
      >
        <NavIcon name="search" />
      </span>
      <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-outline-variant px-1 font-sans text-[10px] text-on-surface-subtle">
        ⌘K
      </kbd>
    </form>
  );
}

function UserMenu({
  displayName,
  signingOut,
  onSignOut,
}: {
  readonly displayName: string;
  readonly signingOut: boolean;
  readonly onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 rounded-md border border-outline-variant bg-white/[0.08] px-2.5 py-2 text-left transition-colors hover:bg-white/[0.12] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <Avatar name={displayName} size="md" />
        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="truncate text-body-sm font-semibold text-on-surface">{displayName}</span>
          <span className="truncate text-[11px] text-on-surface-subtle">已登录 · 协作工作台</span>
        </span>
      </button>
      {open ? (
        <div
          role="menu"
          className="glass-card-strong absolute bottom-[calc(100%+8px)] left-0 right-0 z-40 rounded-xl p-1.5"
        >
          <button
            type="button"
            role="menuitem"
            onClick={onSignOut}
            disabled={signingOut}
            className="w-full rounded px-2.5 py-2 text-left text-body-sm text-on-surface-secondary transition-colors hover:bg-white/[0.08] hover:text-on-surface disabled:opacity-50"
          >
            {signingOut ? "正在退出…" : "登出"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function NavErrors({
  error,
  sessionError,
}: {
  readonly error: ApiError | null;
  readonly sessionError: ApiError | null;
}) {
  if (error === null && sessionError === null) return null;
  const active = error ?? sessionError;
  return active === null ? null : (
    <div className="px-page pt-4">
      <ErrorNotice code={active.code} requestId={active.requestId} />
    </div>
  );
}

function useNavLifecycle(router: ReturnType<typeof useRouter>, refresh: () => void) {
  const [tick, setTick] = useState(0);
  // 权限版本变化后丢弃当前页数据并重新拉取（03-frontend §6）。
  useEffect(
    () =>
      permissionTracker.subscribe(() => {
        router.refresh();
        setTick((value) => value + 1);
      }),
    [router],
  );
  // 布局在路由切换时保持挂载：只在登录 / 注册 / 登出等会话变化事件发生时静默重取，
  // 不再随每次路由切换重置会话，避免导航项闪烁与额外请求。
  useEffect(() => {
    const onSessionChanged = (): void => {
      refresh();
    };
    window.addEventListener(SESSION_CHANGED_EVENT_NAME, onSessionChanged);
    return () => window.removeEventListener(SESSION_CHANGED_EVENT_NAME, onSessionChanged);
  }, [refresh]);
  return tick;
}

function MinimalHeader({
  displayName,
  signingOut,
  onSignOut,
  loading,
}: {
  readonly displayName: string | null;
  readonly signingOut: boolean;
  readonly onSignOut: () => void;
  readonly loading: boolean;
}) {
  return (
    <header className="border-b border-line bg-topbar backdrop-blur-xl">
      <div className="mx-auto flex h-topbar w-full max-w-[1160px] items-center justify-between gap-4 px-page">
        <Logo subtitle={false} size="sm" />
        <div className="flex items-center gap-3">
          {displayName === null ? (
            loading ? null : (
              <>
                <Link href="/login" className="link-accent">
                  登录
                </Link>
                <Link
                  href="/register"
                  className="text-body-sm font-semibold text-on-surface-secondary hover:text-on-surface"
                >
                  注册
                </Link>
              </>
            )
          ) : (
            <>
              <span className="flex items-center gap-2 text-body-sm text-on-surface-secondary">
                <Avatar name={displayName} size="sm" />
                {displayName}
              </span>
              <Button variant="secondary" size="sm" onClick={onSignOut} disabled={signingOut}>
                {signingOut ? "正在退出…" : "登出"}
              </Button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

/**
 * 三段式应用壳层（03-frontend §4.2）：工作区（侧栏 224 + 顶栏 60）、极简页头、自带页头页。
 * 工作台级导航只回答「我是谁」；侧栏「当前项目」入口依据项目概览响应的 viewer_roles，
 * 不缓存权限；公开页、登录注册与邀请兑换页由页面自绘页头。
 */
export function AppNav({ children }: { readonly children?: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const { status, session, error: sessionError, refresh, signOut } = useSession();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const tick = useNavLifecycle(router, refresh);
  const nav = buildNavState({
    status,
    pathname,
    displayName: session?.display_name,
  });
  const authenticated = status === "authenticated";
  const displayName = session?.display_name ?? null;
  const slug = projectSlugFromPath(pathname);
  const project = useProjectNavState(slug, authenticated, tick);
  const unread = useUnreadCount(authenticated, pathname, tick);
  const breadcrumb = useBreadcrumb(pathname, project, slug);

  const handleSignOut = useCallback(() => {
    void performSignOut({ signingOut, router, signOut, setSigningOut, setError });
  }, [signingOut, router, signOut]);

  if (isBarePath(pathname)) {
    return <>{children}</>;
  }

  if (!authenticated) {
    return (
      <div className="flex min-h-screen flex-col">
        <MinimalHeader
          displayName={null}
          signingOut={signingOut}
          onSignOut={handleSignOut}
          loading={status === "loading"}
        />
        <NavErrors error={error} sessionError={sessionError} />
        <main className="mx-auto w-full max-w-[1160px] flex-1 space-y-5 px-page py-6">
          {children}
        </main>
      </div>
    );
  }

  const roles = project?.roles ?? [];
  const isMember = roles.length > 0;
  const isOwner = roles.includes("OWNER");
  const projectBase = slug === null ? null : `/projects/${encodeURIComponent(slug)}`;
  const activeProjectTab = (() => {
    if (slug === null || projectBase === null) return null;
    if (pathname === projectBase || pathname === `${projectBase}/`) return "overview";
    if (pathname.startsWith(`${projectBase}/merge-requests`)) return "merge-requests";
    if (pathname.startsWith(`${projectBase}/branches`)) return "branches";
    if (pathname.startsWith(`${projectBase}/members`)) return "members";
    if (pathname.startsWith(`${projectBase}/settings`)) return "settings";
    if (pathname.startsWith(`${projectBase}/mrs`)) return "merge-requests";
    return "overview";
  })();

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-sidebar shrink-0 flex-col border-r border-line bg-panel backdrop-blur-xl lg:flex">
        <div className="px-5 pb-4 pt-5">
          <Logo subtitle size="sm" />
        </div>
        <div className="px-3">
          <div className="rounded-md border border-outline-variant bg-white/[0.08] px-3 py-2.5">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-[7px] border border-outline-variant bg-white/[0.10] text-[11px] font-semibold text-on-surface">
                墨
              </span>
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="truncate text-body-sm font-semibold text-on-surface">
                  墨章工作室
                </span>
                <span className="truncate text-[11px] text-on-surface-subtle">
                  企业版 · 协作工作台
                </span>
              </span>
            </div>
          </div>
        </div>
        <nav aria-label="侧边栏导航" className="mt-4 flex-1 space-y-1 overflow-y-auto px-3 pb-4">
          <p className="section-label mb-1.5 mt-2">工作台</p>
          {nav.showWorkspaceLinks ? (
            <>
              <SidebarLink
                href="/my-projects"
                icon="projects"
                label="我的项目"
                active={pathname === "/my-projects"}
              />
              {nav.showWorkbench ? (
                <SidebarLink
                  href="/workbench"
                  icon="workbench"
                  label="审稿工作台"
                  active={pathname === "/workbench"}
                />
              ) : null}
              <SidebarLink
                href="/notifications"
                icon="notifications"
                label="通知中心"
                active={pathname === "/notifications"}
                badge={unread}
              />
              {nav.showInvitations ? (
                <SidebarLink
                  href="/invitations"
                  icon="invitations"
                  label="收到的邀请"
                  active={pathname === "/invitations"}
                />
              ) : null}
            </>
          ) : null}
          {projectBase !== null ? (
            <>
              <p className="section-label mb-1.5 mt-5">当前项目</p>
              <SidebarLink
                href={projectBase}
                icon="overview"
                label="项目概览"
                active={activeProjectTab === "overview" && pathname === projectBase}
              />
              {isMember ? (
                <>
                  <SidebarLink
                    href={`${projectBase}/merge-requests`}
                    icon="requests"
                    label="合并请求"
                    active={activeProjectTab === "merge-requests"}
                  />
                  <SidebarLink
                    href={`${projectBase}/branches`}
                    icon="branches"
                    label="分支"
                    active={activeProjectTab === "branches"}
                  />
                </>
              ) : null}
              {isOwner ? (
                <>
                  <SidebarLink
                    href={`${projectBase}/members`}
                    icon="members"
                    label="成员与邀请"
                    active={activeProjectTab === "members"}
                  />
                  <SidebarLink
                    href={`${projectBase}/settings`}
                    icon="settings"
                    label="设置"
                    active={activeProjectTab === "settings"}
                  />
                </>
              ) : null}
            </>
          ) : null}
        </nav>
        <div className="border-t border-line p-3">
          {displayName === null ? null : (
            <UserMenu displayName={displayName} signingOut={signingOut} onSignOut={handleSignOut} />
          )}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-topbar shrink-0 items-center gap-3 border-b border-line bg-topbar px-7 backdrop-blur-xl">
          <div className="flex min-w-0 items-center gap-3">
            <Link href="/my-projects" className="lg:hidden" aria-label="Manuscript 工作台">
              <span className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-lg bg-brand/90 font-sans text-[15px] font-bold text-on-surface">
                M
              </span>
            </Link>
            <p className="truncate text-body-sm font-medium text-on-surface-variant">
              {breadcrumb}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2.5">
            <TopbarSearch projectSlug={slug} />
            <Link href="/notifications" className="icon-btn relative" aria-label="通知中心">
              <NavIcon name="bell" />
              {unread > 0 ? (
                <span className="absolute -right-1 -top-1 inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-brand px-1 text-[10px] font-semibold leading-none text-on-surface">
                  {unread}
                </span>
              ) : null}
            </Link>
            <Link href="/" className="icon-btn" aria-label="帮助与关于">
              ?
            </Link>
            {displayName === null ? null : (
              <span className="ml-2 hidden items-center gap-2 sm:flex">
                <span className="text-body-sm font-medium text-on-surface-secondary">
                  {displayName}
                </span>
                <Avatar name={displayName} size="md" />
              </span>
            )}
          </div>
        </header>
        <NavErrors error={error} sessionError={sessionError} />
        <main className="mx-auto w-full max-w-[1160px] flex-1 space-y-5 px-page py-6">
          {children}
        </main>
      </div>
    </div>
  );
}
