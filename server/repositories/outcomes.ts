import type { ErrorCode } from "../../contracts/enums";

// 仓储只回「数据事实 + 让上层能直接映射成错误码的判别值」，不抛业务异常、也不写 HTTP 语义，
// 因此这里只表达「成功拿到了什么」与「因为什么没能拿到」。映射规则见 01 §8。
export interface RepoSuccess<TValue> {
  readonly ok: true;
  readonly value: TValue;
}

export interface RepoFailure {
  readonly ok: false;
  readonly code: ErrorCode;
  // 仅 main_advanced 携带（01 §7 错误信封 current_main_revision_token）。
  readonly currentMainRevisionToken?: string;
}

export type RepoOutcome<TValue> = RepoSuccess<TValue> | RepoFailure;

export function repoSuccess<TValue>(value: TValue): RepoSuccess<TValue> {
  return { ok: true, value };
}

export function repoFailure(
  code: ErrorCode,
  detail: { readonly currentMainRevisionToken?: string } = {},
): RepoFailure {
  const token = detail.currentMainRevisionToken;
  return token === undefined
    ? { ok: false, code }
    : { ok: false, code, currentMainRevisionToken: token };
}
