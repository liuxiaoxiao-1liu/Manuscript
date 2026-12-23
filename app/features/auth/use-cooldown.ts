"use client";

import { useCallback, useEffect, useState } from "react";

/** 429 之后按钮进入倒计时禁用；不展示剩余次数，也不展示账号信息（04-uiux §3.4）。 */
export const RATE_LIMIT_COOLDOWN_SECONDS = 60;

const TICK_MS = 500;

/** 纯函数便于用固定时钟断言（07-engineering-standards.md §10）。 */
export const secondsUntil = (deadline: number, now: number): number =>
  Math.max(0, Math.ceil((deadline - now) / 1000));

export interface Cooldown {
  remaining: number;
  active: boolean;
  start: () => void;
}

export function useCooldown(seconds: number): Cooldown {
  const [deadline, setDeadline] = useState<number | null>(null);
  const [remaining, setRemaining] = useState(0);

  useEffect(() => {
    if (deadline === null) return;
    const timer = setInterval(() => {
      const next = secondsUntil(deadline, Date.now());
      setRemaining(next);
      if (next === 0) {
        setDeadline(null);
      }
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [deadline]);

  const start = useCallback(() => {
    setDeadline(Date.now() + seconds * 1000);
    setRemaining(seconds);
  }, [seconds]);

  return { remaining, active: remaining > 0, start };
}
