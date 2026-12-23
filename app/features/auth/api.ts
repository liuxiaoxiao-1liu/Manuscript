import { ApiError, apiFetch } from "../../shared/api/client";
import { createCsrfTokenStore } from "../../shared/api/csrf";
import { createPermissionTracker } from "../../shared/api/permission";
import { errorPolicy } from "../../shared/errors/policy";
import { ERROR } from "../contracts/values";
import type { LoginInput, RegisterInput } from "./validation";

export interface AuthSession {
  user_id: string;
  display_name: string;
  csrf_token: string;
}

// 会话令牌在 HttpOnly Cookie 里，前端只持有 CSRF 令牌；两者都不进 localStorage / URL / 日志
// （07-engineering-standards.md §14、03-frontend §11）。实例作用域＝当前浏览器 JS 运行时。
export const csrfTokenStore = createCsrfTokenStore();

// 客户端会话级权限版本跟踪器（03-frontend §6）：随写响应观察 permission_version 并通知订阅者。
// 本模块只在客户端运行时持有实例；RSC / 服务端路径不得 import 使用它，避免跨请求共享状态。
export const permissionTracker = createPermissionTracker();

const LOGIN_KIND = errorPolicy(ERROR.unauthenticated).kind;

const adoptSession = (session: AuthSession): AuthSession => {
  csrfTokenStore.set(session.csrf_token);
  return session;
};

const postJson = <T>(path: string, body: unknown): Promise<T> =>
  apiFetch<T>(path, { method: "POST", body: JSON.stringify(body) }, { csrfTokenStore });

export const loginWithPassword = async (input: LoginInput): Promise<AuthSession> =>
  adoptSession(await postJson<AuthSession>("/api/auth/login", input));

export const registerAccount = async (input: RegisterInput): Promise<AuthSession> =>
  adoptSession(await postJson<AuthSession>("/api/auth/register", input));

export const logout = async (): Promise<void> => {
  try {
    await apiFetch<void>("/api/auth/logout", { method: "POST" }, { csrfTokenStore });
  } finally {
    csrfTokenStore.clear();
  }
};

/**
 * 会话查询：未登录（401 unauthenticated）视为匿名，不抛错（02-backend §14.3）。
 * 其他错误原样抛出，由调用方按 errorPolicy 处理，不把故障伪装成「未登录」。
 */
export const readSession = async (): Promise<AuthSession | null> => {
  try {
    const session = await apiFetch<AuthSession>("/api/auth/session", undefined, { csrfTokenStore });
    return adoptSession(session);
  } catch (error) {
    if (error instanceof ApiError && errorPolicy(error.code).kind === LOGIN_KIND) {
      return null;
    }
    throw error;
  }
};
