import { notFound, redirect } from "next/navigation";
import type { ReactElement } from "react";

import { FailureBlock, PageShell } from "../../features/ui/blocks";
import { shouldNotFound, shouldRedirectToLogin } from "../../features/http/classify";
import type { ApiError } from "../../shared/api/client";
import { buildLoginHref } from "./page-auth";

/** 项目内页面统一的失败分流：401 跳登录、404 统一页、其余页面内失败块（01-common §8）。 */
export function renderPageFailure(input: {
  readonly title: string;
  readonly path: string;
  readonly query?: string;
  readonly error: ApiError;
}): ReactElement {
  if (shouldRedirectToLogin(input.error.code)) {
    redirect(buildLoginHref(input.path, input.query));
  }
  if (shouldNotFound(input.error.code)) notFound();
  return (
    <PageShell title={input.title}>
      <FailureBlock error={input.error} />
    </PageShell>
  );
}
