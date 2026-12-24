import type { Metadata } from "next";
import Link from "next/link";
import { ERROR } from "../../features/contracts/values";
import { Chip } from "../../features/ui/blocks";
import { errorPolicy } from "../../shared/errors/policy";
import { Button } from "../../shared/ui/button";
import { Logo } from "../../shared/ui/logo";
import { AcceptInvitationButton } from "./accept-button";
import { acceptInvitation } from "./actions";
import { InvitationGate } from "./invitation-gate";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "项目邀请",
};

interface SearchParams {
  state?: string | string[];
}

const hasState = (value: string | string[] | undefined, target: string): boolean => {
  if (value === undefined) return false;
  if (Array.isArray(value)) return value.some((item) => item === target);
  return value === target;
};

const INVALID_REASONS = [
  { title: "链接已过期", description: "邀请超过有效期后自动失效，需要主编重新发出邀请。" },
  {
    title: "已被撤销或已使用",
    description: "邀请令牌一次性有效，兑换后立即失效，撤销后不可恢复。",
  },
  { title: "账号身份不符", description: "邀请只对指定账号生效，请使用被邀请的账号登录后再试。" },
];

export default async function InvitationPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { token } = await params;
  const state = (await searchParams).state;
  const invalid = hasState(state, "invalid");
  const archived = hasState(state, "archived");

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-[1160px] flex-col px-5 py-8">
      <header className="flex items-center justify-between">
        <Logo subtitle />
        <Link
          href="/login"
          className="text-body-sm text-on-surface-secondary hover:text-on-surface"
        >
          登录其他账号
        </Link>
      </header>

      <main className="flex flex-1 items-center justify-center py-10">
        {invalid || archived ? (
          <div className="w-full max-w-[640px] space-y-4">
            <div className="glass-card-strong rounded-2xl p-8">
              <div className="flex items-center gap-2">
                <Chip tone="secondary">项目邀请</Chip>
                <Chip tone="neutral">链接无效</Chip>
              </div>
              <h1 className="mt-4 font-sans text-headline-md font-bold text-on-surface">
                {archived ? "项目已归档" : "邀请链接已失效"}
              </h1>
              {archived ? (
                // 03-frontend.md §4：身份匹配且项目已归档展示归档提示，不显示为「链接无效」。
                <p className="mt-2 text-body-md text-on-surface-variant">
                  {errorPolicy(ERROR.project_archived).message}
                </p>
              ) : (
                // 03-frontend.md §4：兑换失败统一「链接无效」，不区分过期 / 撤销 / 已用 / 身份不符。
                <p className="mt-2 text-body-md text-on-surface-variant">
                  链接无效：该邀请已过期、被撤销、已被使用，或当前登录账号与邀请身份不符。
                </p>
              )}
              <div className="mt-6 flex flex-wrap gap-3">
                <Link href="/">
                  <Button variant="primary" size="sm">
                    返回首页
                  </Button>
                </Link>
                <Link href="/login">
                  <Button variant="secondary" size="sm">
                    登录其他账号
                  </Button>
                </Link>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {INVALID_REASONS.map((reason) => (
                <div key={reason.title} className="glass-card rounded-xl p-4">
                  <p className="text-body-sm font-semibold text-on-surface">{reason.title}</p>
                  <p className="mt-1.5 text-[12px] leading-5 text-on-surface-variant">
                    {reason.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="w-full max-w-[520px]">
            <div className="glass-card-strong rounded-2xl p-8 sm:p-10">
              <Chip tone="violet">项目邀请</Chip>
              <h1 className="mt-4 font-sans text-headline-md font-bold text-on-surface">
                项目邀请
              </h1>
              <p className="mt-1.5 text-body-sm text-on-surface-variant">
                接受后按邀请授予的角色加入项目
              </p>
              <div className="glass-inset mt-6 rounded-xl p-4 text-body-sm text-on-surface-secondary">
                邀请令牌一次性有效，兑换后立即失效。
              </div>
              <InvitationGate token={token}>
                <form action={acceptInvitation.bind(null, token)} className="mt-6 space-y-3">
                  <AcceptInvitationButton />
                  <Link
                    href="/my-projects"
                    className="block text-body-sm text-on-surface-variant hover:text-on-surface"
                  >
                    暂不接受，返回我的项目
                  </Link>
                </form>
              </InvitationGate>
            </div>
            <p className="mt-5 text-center text-[11px] text-on-surface-subtle">
              接受邀请即表示同意遵守项目协作规范与评审礼仪。
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
