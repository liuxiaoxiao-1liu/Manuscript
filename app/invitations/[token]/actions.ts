"use server";

import { notFound, redirect } from "next/navigation";
import { buildLoginHref } from "../../projects/_lib/page-auth";
import { ApiError } from "../../shared/api/client";
import { serverApiFetch } from "../../features/http/read";
import { classifyExchangeFailure, EXCHANGE_FAILURE } from "./exchange-error";

// 兑换是显式登录入口：401 先跳登录并在登录后回到本页（01-common §8）；
// 404 走统一 404；invite_invalid / invite_role_invalid 统一「链接无效」（03-frontend §4）；
// 身份匹配且项目已归档（project_archived）单独展示归档提示，不伪装成「链接无效」（03 §4）。
// 其余错误不伪装成「链接无效」，原样抛出交给错误边界（07-engineering-standards.md §4）。
export async function acceptInvitation(token: string): Promise<void> {
  const invitationPath = `/invitations/${encodeURIComponent(token)}`;

  try {
    await serverApiFetch(`/api/invitations/${encodeURIComponent(token)}/accept`, {
      method: "POST",
    });
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    const failure = classifyExchangeFailure(error.code);
    if (failure === EXCHANGE_FAILURE.login) {
      redirect(buildLoginHref(invitationPath));
    }
    if (failure === EXCHANGE_FAILURE.notFound) {
      notFound();
    }
    if (failure === EXCHANGE_FAILURE.archived) {
      redirect(`${invitationPath}?state=archived`);
    }
    if (failure === EXCHANGE_FAILURE.unexpected) {
      throw error;
    }
    redirect(`${invitationPath}?state=invalid`);
  }

  redirect("/my-projects");
}
