import type { Metadata } from "next";
import { ERROR } from "../../features/contracts/values";
import { PageShell } from "../../features/ui/blocks";
import { errorPolicy } from "../../shared/errors/policy";
import { Button, Card } from "../../shared/ui";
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
    <PageShell title="项目邀请" description="接受后按邀请授予的角色加入项目">
      <Card>
        {archived ? (
          // 03-frontend.md §4：身份匹配且项目已归档展示归档提示，不显示为「链接无效」。
          <p className="text-title-md text-secondary">
            {errorPolicy(ERROR.project_archived).message}
          </p>
        ) : invalid ? (
          // 03-frontend.md §4：兑换失败统一「链接无效」，不区分过期 / 撤销 / 已用 / 身份不符。
          <p className="text-title-md text-secondary">链接无效</p>
        ) : (
          <InvitationGate token={token}>
            <form action={acceptInvitation.bind(null, token)} className="space-y-3">
              <p className="text-body-md text-on-surface">邀请令牌一次性有效，兑换后立即失效。</p>
              <Button type="submit" variant="primary" size="sm">
                接受邀请
              </Button>
            </form>
          </InvitationGate>
        )}
      </Card>
    </PageShell>
  );
}
