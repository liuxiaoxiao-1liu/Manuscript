"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useSession } from "../../features/auth/use-session";
import { buildLoginHref } from "../../projects/_lib/page-auth";
import { AsyncState } from "../../shared/ui/async-state";
import { ErrorNotice } from "../../shared/ui/error-notice";

/**
 * 邀请兑换页是显式登录入口：未登录先跳登录并回本页（03-frontend §4、01-common §8）。
 * 页面本体保持服务端组件，只有这一层做客户端会话判定与跳转。
 */
export function InvitationGate({ token, children }: { token: string; children: ReactNode }) {
  const router = useRouter();
  const session = useSession();
  const loginHref = buildLoginHref(`/invitations/${encodeURIComponent(token)}`);

  useEffect(() => {
    if (session.status === "anonymous") {
      router.replace(loginHref);
    }
  }, [loginHref, router, session.status]);

  if (session.status === "error" && session.error !== null) {
    return <ErrorNotice code={session.error.code} requestId={session.error.requestId} />;
  }
  if (session.status !== "authenticated") {
    return <AsyncState state="loading" />;
  }
  return <>{children}</>;
}
