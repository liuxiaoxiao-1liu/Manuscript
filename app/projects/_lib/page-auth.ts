import { resolveNextPath } from "../../features/auth/next-path";

// 数据页的 401 回跳地址与查询串拼装。
// 放在页面目录下是因为本轮文件边界只放开 app/my-projects、app/notifications、
// app/projects、app/invitations；待边界放宽后应迁到 app/features 的页面工具模块。
// 白名单复用登录页同一份 resolveNextPath（07-engineering-standards.md §14）。

export const buildQueryString = (entries: Record<string, string | null | undefined>): string => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(entries)) {
    if (typeof value === "string" && value.length > 0) {
      search.set(key, value);
    }
  }
  return search.toString();
};

/** 当前页的站内路径（含原查询串）→ `/login?next=...`；非法路径由 resolveNextPath 回我的项目。 */
export const buildLoginHref = (pathname: string, search?: string): string => {
  const query = (search ?? "").replace(/^\?/, "");
  const target = resolveNextPath(query.length === 0 ? pathname : `${pathname}?${query}`);
  return `/login?next=${encodeURIComponent(target)}`;
};
