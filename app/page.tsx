import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "./features/ui/blocks";
import { Card } from "./shared/ui";

export const metadata: Metadata = {
  title: "Manuscript",
  description: "协作写作与合并审阅工作台",
};

const ENTRY_LINKS = [
  {
    href: "/my-projects",
    title: "我的项目",
    description: "查看你参与的项目、各自角色与归档状态。",
  },
  {
    href: "/notifications",
    title: "站内通知",
    description: "查看指派、评审、合并与邀请相关的事件提醒。",
  },
];

export default function HomePage() {
  return (
    <PageShell title="Manuscript" description="协作写作与合并审阅工作台">
      <Card>
        <p className="text-body-md text-on-surface">
          作者在分支写作并提交合并请求，主编指派审稿人，审稿人通过或请求修改，主编合并进主干；公开页只展示已合并的主干内容。
        </p>
      </Card>
      <ul className="grid gap-md sm:grid-cols-2">
        {ENTRY_LINKS.map((entry) => (
          <li key={entry.href}>
            <Card>
              <Link
                href={entry.href}
                className="text-title-md text-primary underline-offset-4 hover:underline"
              >
                {entry.title}
              </Link>
              <p className="mt-xs text-body-sm text-on-surface-variant">{entry.description}</p>
            </Card>
          </li>
        ))}
      </ul>
      <p className="text-body-sm text-on-surface-variant">
        公开页地址形如 /p/&lt;项目 slug&gt;，免登录只读。
      </p>
    </PageShell>
  );
}
