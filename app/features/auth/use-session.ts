"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../../shared/api/client";
import { readSession, type AuthSession } from "./api";

export type SessionStatus = "loading" | "authenticated" | "anonymous" | "error";

export interface SessionState {
  status: SessionStatus;
  session: AuthSession | null;
  error: ApiError | null;
  refresh: () => void;
  signOut: () => void;
}

/**
 * 当前会话。未登录时 status 为 anonymous、session 为 null（401 不报错）。
 * 不做权限推断：会话只说明「我是谁」，可见性由服务端裁剪（03-frontend §1）。
 */
export function useSession(): SessionState {
  const [status, setStatus] = useState<SessionStatus>("loading");
  const [session, setSession] = useState<AuthSession | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    readSession()
      .then((next) => {
        if (cancelled) return;
        setSession(next);
        setError(null);
        setStatus(next === null ? "anonymous" : "authenticated");
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(cause instanceof ApiError ? cause : null);
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [generation]);

  const refresh = useCallback(() => {
    // 已有会话结果时静默重取，不再切回 loading 导致导航项整体闪烁消失。
    setGeneration((value) => value + 1);
  }, []);

  const signOut = useCallback(() => {
    setSession(null);
    setError(null);
    setStatus("anonymous");
  }, []);

  return { status, session, error, refresh, signOut };
}
