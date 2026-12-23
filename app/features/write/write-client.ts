"use client";

// 写请求的客户端发送层：统一注入 CSRF 令牌，并在 403 时重新取会话令牌重试一次
// （03-frontend §11、07 §14）。会话令牌与会话绑定，CSRF 令牌只存在内存 store（auth/api.ts）。

import type { CsrfTokenStore } from "../../shared/api/csrf";
import { ApiError, apiFetch } from "../../shared/api/client";
import type { PermissionTracker } from "../../shared/api/permission";
import { csrfTokenStore, permissionTracker, readSession } from "../auth/api";
import { ERROR } from "../contracts/values";
import type { WriteRequestSpec } from "./requests";

export interface WriteSenderDeps {
  readonly fetchJson: typeof apiFetch;
  readonly csrfTokenStore: CsrfTokenStore;
  /** 会话级权限版本跟踪器：写响应带 permission_version 时通知订阅者失效本地数据（03 §6）。 */
  readonly permissionTracker: PermissionTracker;
  /** 重新读取当前会话；成功时会把新的 CSRF 令牌写入 store（auth/api.ts readSession）。 */
  readonly refreshSession: () => Promise<unknown>;
}

const DEFAULT_DEPS: WriteSenderDeps = {
  fetchJson: apiFetch,
  csrfTokenStore,
  permissionTracker,
  refreshSession: readSession,
};

const buildInit = (spec: WriteRequestSpec): RequestInit => ({
  method: spec.method,
  ...(spec.body === null ? {} : { body: JSON.stringify(spec.body) }),
});

const tryRefreshSession = async (deps: WriteSenderDeps): Promise<void> => {
  try {
    await deps.refreshSession();
  } catch {
    // 刷新会话失败时不吞掉后续写请求的错误：由写请求本身返回 401/403 再按策略分流（03 §11）。
  }
};

/**
 * 发送写请求：若本地没有 CSRF 令牌先取一次会话；若 403 视为令牌缺失/过期，
 * 重新取会话令牌并重试一次，仍失败原样抛出给调用方按 forbidden 处理。
 */
export async function sendWriteRequest<T>(
  spec: WriteRequestSpec,
  deps: WriteSenderDeps = DEFAULT_DEPS,
): Promise<T> {
  if (deps.csrfTokenStore.get() === null) {
    await tryRefreshSession(deps);
  }
  const options = {
    csrfTokenStore: deps.csrfTokenStore,
    permissionTracker: deps.permissionTracker,
  };
  try {
    return await deps.fetchJson<T>(spec.path, buildInit(spec), options);
  } catch (cause) {
    if (!(cause instanceof ApiError) || cause.code !== ERROR.forbidden) {
      throw cause;
    }
    await tryRefreshSession(deps);
    return deps.fetchJson<T>(spec.path, buildInit(spec), options);
  }
}
