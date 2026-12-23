import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import {
  INVALID_CREDENTIALS,
  RATE_LIMITED,
  createAuthConfig,
  createAuthContext,
  createSlidingWindowLimiter,
  login,
  register,
} from "@server/auth";
import type { Logger } from "@server/observability/logger";

import { probeDatabase, reportSkip } from "../support/database";
import { cleanupAuthPrefix, connectAuthDatabase, createAuthPrefix, emailFor } from "./support";

// 02 §14.5：登录按 IP 与邮箱双维度、注册按 IP；达到阈值即 429，且不透露账号是否存在。
const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const PASSWORD = "correct horse battery";
const silentLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

suite("认证限流（02 §14.5）", () => {
  const prefix = createAuthPrefix("rate");
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  /** 阈值从配置读取：这里用等比缩小后的阈值，避免为了触发 429 跑 20 次 Argon2。 */
  function context() {
    const config = createAuthConfig({
      rateLimit: { loginEmailFailures: 3, loginIpAttempts: 4, registerIpAttempts: 2 },
    });
    const clock = (): Date => new Date();
    return createAuthContext({
      db: database().db,
      config,
      logger: silentLogger,
      clock,
      limiter: createSlidingWindowLimiter({ windowMs: config.rateLimit.windowMs, clock }),
    });
  }

  beforeAll(async () => {
    handle = connectAuthDatabase(probe.available ? probe.url : "");
    await cleanupAuthPrefix(handle.db, prefix);
  }, 30_000);

  afterAll(async () => {
    if (handle !== undefined) {
      await cleanupAuthPrefix(handle.db, prefix);
      await handle.pool.end();
    }
  }, 30_000);

  it("注册：同一 IP 第 3 次尝试即 429，换 IP 不受影响", async () => {
    const ctx = context();
    const ip = `${prefix}-reg-ip`;

    const first = await register(ctx, {
      email: emailFor(prefix, "rate-a"),
      password: PASSWORD,
      sourceIp: ip,
    });
    const second = await register(ctx, {
      email: emailFor(prefix, "rate-b"),
      password: PASSWORD,
      sourceIp: ip,
    });
    const third = await register(ctx, {
      email: emailFor(prefix, "rate-c"),
      password: PASSWORD,
      sourceIp: ip,
    });
    const otherIp = await register(ctx, {
      email: emailFor(prefix, "rate-d"),
      password: PASSWORD,
      sourceIp: `${prefix}-reg-ip-other`,
    });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(third).toEqual({ ok: false, code: RATE_LIMITED });
    expect(otherIp.ok).toBe(true);
  });

  it("登录：同一邮箱连续失败达阈值后 429，且不再执行凭据校验", async () => {
    const ctx = context();
    const email = emailFor(prefix, "rate-login");
    const ip = `${prefix}-login-ip`;

    const created = await register(ctx, { email, password: PASSWORD, sourceIp: ip });
    expect(created.ok).toBe(true);

    const failures = [];
    for (let index = 0; index < 3; index += 1) {
      failures.push(await login(ctx, { email, password: "wrong password value", sourceIp: ip }));
    }
    const limited = await login(ctx, { email, password: PASSWORD, sourceIp: ip });

    expect(failures).toEqual([
      { ok: false, code: INVALID_CREDENTIALS },
      { ok: false, code: INVALID_CREDENTIALS },
      { ok: false, code: INVALID_CREDENTIALS },
    ]);
    expect(limited).toEqual({ ok: false, code: RATE_LIMITED });
  });

  it("登录：不存在的邮箱同样触发限额，不能用 429 区分账号是否存在", async () => {
    const ctx = context();
    const ip = `${prefix}-enum-ip`;
    const email = emailFor(prefix, "absent");

    const attempts = [];
    for (let index = 0; index < 4; index += 1) {
      attempts.push(await login(ctx, { email, password: PASSWORD, sourceIp: ip }));
    }

    expect(attempts.slice(0, 3)).toEqual([
      { ok: false, code: INVALID_CREDENTIALS },
      { ok: false, code: INVALID_CREDENTIALS },
      { ok: false, code: INVALID_CREDENTIALS },
    ]);
    expect(attempts[3]).toEqual({ ok: false, code: RATE_LIMITED });
  });

  it("登录：同一 IP 的尝试次数达阈值即 429，换 IP 仍可正常判定", async () => {
    const ctx = context();
    const ip = `${prefix}-ip-limit`;
    const email = emailFor(prefix, "ip-limit");

    const created = await register(ctx, { email, password: PASSWORD, sourceIp: ip });
    expect(created.ok).toBe(true);

    const otherEmails = ["e1", "e2", "e3", "e4"].map((label) =>
      emailFor(prefix, `ip-limit-${label}`),
    );
    for (const other of otherEmails) {
      await login(ctx, { email: other, password: "wrong password value", sourceIp: ip });
    }

    const limited = await login(ctx, { email, password: PASSWORD, sourceIp: ip });
    const freshIp = await login(ctx, { email, password: PASSWORD, sourceIp: `${prefix}-fresh-ip` });

    expect(limited).toEqual({ ok: false, code: RATE_LIMITED });
    expect(freshIp.ok).toBe(true);
  });
});
