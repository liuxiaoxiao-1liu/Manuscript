"use client";

// 写操作组件共用的提交状态：pending 禁用、错误分流、把跳转交给页面组件执行
// （页面组件持有 buildLoginHref / notFound，避免 features 依赖页面目录）。

import { useRef, useState } from "react";

import { ApiError } from "../../shared/api/client";
import { classifyWriteError, type WriteErrorDecision } from "./error-routing";
import type { WriteRequestSpec } from "./requests";
import { sendWriteRequest } from "./write-client";

export type WriteRunResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly decision: WriteErrorDecision | null };

export interface WriteActionState<T> {
  readonly pendingKey: string | null;
  readonly pending: boolean;
  readonly error: WriteErrorDecision | null;
  readonly run: (key: string, request: WriteRequestSpec) => Promise<WriteRunResult<T>>;
  readonly reportError: (error: ApiError) => WriteErrorDecision;
  readonly clearError: () => void;
}

export function useWriteAction<T>(): WriteActionState<T> {
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [error, setError] = useState<WriteErrorDecision | null>(null);
  // 同步锁：state 在同一渲染帧内尚未更新，连续快速点击时用 ref 立即拦截重复提交。
  const pendingRef = useRef(false);

  const reportError = (cause: ApiError): WriteErrorDecision => {
    const decision = classifyWriteError(cause);
    setError(decision);
    return decision;
  };

  const clearError = (): void => setError(null);

  const run = async (key: string, request: WriteRequestSpec): Promise<WriteRunResult<T>> => {
    if (pendingRef.current) {
      return { ok: false, decision: null };
    }
    pendingRef.current = true;
    setPendingKey(key);
    setError(null);
    try {
      return { ok: true, data: await sendWriteRequest<T>(request) };
    } catch (cause) {
      if (!(cause instanceof ApiError)) throw cause;
      return { ok: false, decision: reportError(cause) };
    } finally {
      pendingRef.current = false;
      setPendingKey(null);
    }
  };

  return { pendingKey, pending: pendingKey !== null, error, run, reportError, clearError };
}
