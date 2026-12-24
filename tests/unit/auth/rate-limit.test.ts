import { describe, expect, it } from "vitest";

import {
  createSlidingWindowLimiter,
  loginEmailKey,
  loginIpKey,
  registerIpKey,
} from "@server/auth/rate-limit";
import { DEFAULT_AUTH_CONFIG } from "@server/auth/config";

// 02 §14.5：15 分钟滚动窗口；登录 IP 20 次尝试、邮箱 10 次失败、注册 IP 5 次尝试。
const WINDOW_MS = 15 * 60_000;

function createClock(start = new Date("2026-12-15T00:00:00.000Z")) {
  let current = start;
  return {
    clock: (): Date => current,
    advance(ms: number): void {
      current = new Date(current.getTime() + ms);
    },
  };
}

describe("滚动窗口限流器（02 §14.5）", () => {
  it("达到阈值即判定受限，未达到不判定", () => {
    const { clock } = createClock();
    const limiter = createSlidingWindowLimiter({ windowMs: WINDOW_MS, clock });

    for (let index = 0; index < 4; index += 1) {
      expect(limiter.isLimited("k", 5)).toBe(false);
      limiter.record("k");
    }

    expect(limiter.count("k")).toBe(4);
    expect(limiter.isLimited("k", 5)).toBe(false);

    limiter.record("k");

    expect(limiter.count("k")).toBe(5);
    expect(limiter.isLimited("k", 5)).toBe(true);
  });

  it("窗口滑动：超过 15 分钟的事件不再计数，恰好到期的事件仍计数", () => {
    const { clock, advance } = createClock();
    const limiter = createSlidingWindowLimiter({ windowMs: WINDOW_MS, clock });

    limiter.record("k");
    advance(WINDOW_MS - 1);
    limiter.record("k");
    expect(limiter.count("k")).toBe(2);

    advance(1);
    expect(limiter.count("k")).toBe(1);

    advance(WINDOW_MS);
    expect(limiter.count("k")).toBe(0);
  });

  it("不同键互不影响", () => {
    const { clock } = createClock();
    const limiter = createSlidingWindowLimiter({ windowMs: WINDOW_MS, clock });

    for (let index = 0; index < 5; index += 1) {
      limiter.record(registerIpKey("10.0.0.1"));
    }

    expect(limiter.isLimited(registerIpKey("10.0.0.1"), 5)).toBe(true);
    expect(limiter.isLimited(registerIpKey("10.0.0.2"), 5)).toBe(false);
  });

  it("三个维度前缀互不相同，不会串桶", () => {
    const keys = new Set([loginIpKey("same"), loginEmailKey("same"), registerIpKey("same")]);

    expect(keys.size).toBe(3);
  });

  it("reset 只清指定键，无参时清空", () => {
    const { clock } = createClock();
    const limiter = createSlidingWindowLimiter({ windowMs: WINDOW_MS, clock });

    limiter.record("a");
    limiter.record("b");
    limiter.reset("a");

    expect(limiter.count("a")).toBe(0);
    expect(limiter.count("b")).toBe(1);

    limiter.reset();

    expect(limiter.count("b")).toBe(0);
  });

  it("阈值必须是正整数（配置错误不能变成静默放行）", () => {
    const { clock } = createClock();
    const limiter = createSlidingWindowLimiter({ windowMs: WINDOW_MS, clock });

    expect(() => limiter.isLimited("k", 0)).toThrow(TypeError);
    expect(() => limiter.isLimited("k", 1.5)).toThrow(TypeError);
  });

  it("键数达到上限时优先清理过期桶，避免伪造键导致内存无界增长", () => {
    const { clock, advance } = createClock();
    const limiter = createSlidingWindowLimiter({ windowMs: WINDOW_MS, clock, maxKeys: 2 });

    limiter.record("a");
    limiter.record("b");
    advance(WINDOW_MS + 1);
    limiter.record("c");

    expect(limiter.count("a")).toBe(0);
    expect(limiter.count("b")).toBe(0);
    expect(limiter.count("c")).toBe(1);
  });

  it("无过期桶可清理时按最早写入淘汰", () => {
    const { clock } = createClock();
    const limiter = createSlidingWindowLimiter({ windowMs: WINDOW_MS, clock, maxKeys: 2 });

    limiter.record("a");
    limiter.record("b");
    limiter.record("c");

    expect(limiter.count("a")).toBe(0);
    expect(limiter.count("b")).toBe(1);
    expect(limiter.count("c")).toBe(1);
  });

  it("键数上限必须是正整数", () => {
    const { clock } = createClock();
    expect(() => createSlidingWindowLimiter({ windowMs: WINDOW_MS, clock, maxKeys: 0 })).toThrow(
      TypeError,
    );
  });
});

describe("02 §14.5 的阈值常量", () => {
  it("默认配置等于文档阈值", () => {
    expect(DEFAULT_AUTH_CONFIG.rateLimit.windowMs).toBe(WINDOW_MS);
    expect(DEFAULT_AUTH_CONFIG.rateLimit.loginIpAttempts).toBe(20);
    expect(DEFAULT_AUTH_CONFIG.rateLimit.loginEmailFailures).toBe(10);
    expect(DEFAULT_AUTH_CONFIG.rateLimit.registerIpAttempts).toBe(5);
  });

  it("三个维度按文档阈值独立触发", () => {
    const { clock } = createClock();
    const limiter = createSlidingWindowLimiter({ windowMs: WINDOW_MS, clock });
    const ipKey = loginIpKey("203.0.113.7");
    const emailKey = loginEmailKey("someone@example.test");

    for (let index = 0; index < 10; index += 1) {
      limiter.record(emailKey);
    }
    expect(limiter.isLimited(emailKey, 10)).toBe(true);
    expect(limiter.isLimited(ipKey, 20)).toBe(false);

    for (let index = 0; index < 20; index += 1) {
      limiter.record(ipKey);
    }
    expect(limiter.isLimited(ipKey, 20)).toBe(true);
  });
});
