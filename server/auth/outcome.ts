import type { ErrorCode } from "./error-codes";

// 与仓储层同构：服务层回「拿到了什么」或「因为哪个业务码失败」，不抛异常也不写 HTTP 语义
// （01 §8 只认业务码；HTTP 映射在入口层，07 §3）。
export interface AuthSuccess<TValue> {
  readonly ok: true;
  readonly value: TValue;
}

export interface AuthFailure {
  readonly ok: false;
  readonly code: ErrorCode;
}

export type AuthOutcome<TValue> = AuthSuccess<TValue> | AuthFailure;

export function authSuccess<TValue>(value: TValue): AuthOutcome<TValue> {
  return { ok: true, value };
}

export function authFailure<TValue = never>(code: ErrorCode): AuthOutcome<TValue> {
  return { ok: false, code };
}
