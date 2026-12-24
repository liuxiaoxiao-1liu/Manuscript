import type { ProjectRole } from "@contracts/enums";
import Link from "next/link";

import { cx } from "./cx";

export type ProjectTabKey = "overview" | "merge-requests" | "branches" | "members" | "settings";

interface TabItem {
  key: ProjectTabKey;
  label: string;
  href: (base: string) => string;
  ownerOnly?: boolean;
  memberOnly?: boolean;
}

const TABS: TabItem[] = [
  { key: "overview", label: "概览", href: (base) => base },
  {
    key: "merge-requests",
    label: "合并请求",
    href: (base) => `${base}/merge-requests`,
    memberOnly: true,
  },
  { key: "branches", label: "分支", href: (base) => `${base}/branches`, memberOnly: true },
  { key: "members", label: "成员与邀请", href: (base) => `${base}/members`, ownerOnly: true },
  { key: "settings", label: "设置", href: (base) => `${base}/settings`, ownerOnly: true },
];

const TAB_CLASSES =
  "inline-flex items-center rounded-[10px] px-3.5 py-2 text-body-sm font-medium whitespace-nowrap transition-colors";
const ACTIVE_CLASSES = "border border-outline bg-surface-container-high font-semibold text-accent";
const IDLE_CLASSES =
  "border border-transparent text-on-surface-secondary hover:bg-white/[0.07] hover:text-on-surface";

/**
 * 项目页签：玻璃条 + 激活态强调色（06-design-system「Tab bar」）。
 * 入口显隐按 03-frontend §4.2 的入口规则：非成员只显示概览；成员显示合并请求与分支；
 * 仅 OWNER 显示成员与邀请、设置。角色数据必须来自服务端 viewer_roles，不得缓存。
 */
export function ProjectTabs({
  slug,
  active,
  roles,
}: {
  slug: string;
  active: ProjectTabKey;
  roles?: readonly ProjectRole[] | undefined;
}) {
  const base = `/projects/${encodeURIComponent(slug)}`;
  const isOwner = roles?.includes("OWNER") ?? false;
  const isMember = (roles?.length ?? 0) > 0;
  const visible = TABS.filter((tab) => {
    if (tab.ownerOnly) return isOwner;
    if (tab.memberOnly) return isMember;
    return true;
  });
  return (
    <nav
      aria-label="项目导航"
      className="flex items-center gap-1 overflow-x-auto rounded-xl border border-outline-variant bg-surface-container-lowest p-1.5 backdrop-blur-md"
    >
      {visible.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href(base)}
          aria-current={tab.key === active ? "page" : undefined}
          className={cx(TAB_CLASSES, tab.key === active ? ACTIVE_CLASSES : IDLE_CLASSES)}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
