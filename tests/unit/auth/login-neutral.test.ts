import { describe, expect, it } from "vitest";

import { login } from "@server/auth/account";
import { SESSION_COOKIE_NAME, createAuthConfig } from "@server/auth/config";
import { createAuthContext, type AuthContext } from "@server/auth/context";
import { INVALID_CREDENTIALS, INVALID_REQUEST, RATE_LIMITED } from "@server/auth/error-codes";
import { isStorableHash, type PasswordHasher } from "@server/auth/password";
import { createSlidingWindowLimiter } from "@server/auth/rate-limit";
import type { Logger } from "@server/observability/logger";
import type { Database } from "@server/repositories";
import type { UserRow } from "@server/repositories/users";

// 02 §14.2：未知邮箱也必须执行一次等价耗时的哈希校验，失败一律 invalid_credentials。
// 这里用「记录型假哈希器」把「是否做了等价工作」变成可断言的结构事实，
// 而不是靠 wall clock 比较耗时（07 §10 确定性）。
const PASSWORD = "correct horse battery";

interface LogEntry {
  readonly level: string;
  readonly message: string;
  readonly fields: Record<string, unknown> | undefined;
}

type RecordingHasher = PasswordHasher & {
  readonly hashCalls: string[];
  readonly verifyCalls: Array<{ passwordHash: string; password: string }>;
};

function createRecordingHasher(): RecordingHasher {
  const hashCalls: string[] = [];
  const verifyCalls: Array<{ passwordHash: string; password: string }> = [];
  const known = new Map<string, string>();

  return {
    hashCalls,
    verifyCalls,
    async hash(password: string): Promise<string> {
      hashCalls.push(password);
      const digest = `$argon2id$v=19$m=65536,t=3,p=1$c2FsdA$digest${hashCalls.length}`;
      known.set(digest, password);
      return digest;
    },
    async verify(passwordHash: string, password: string): Promise<boolean> {
      verifyCalls.push({ passwordHash, password });
      return known.get(passwordHash) === password;
    },
  };
}

function createRecordingLogger(): Logger & { readonly entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  const push = (level: string) => (message: string, fields?: Record<string, unknown>) => {
    entries.push({ level, message, fields });
  };
  return {
    entries,
    debug: push("debug"),
    info: push("info"),
    warn: push("warn"),
    error: push("error"),
  };
}

/**
 * 只需支持 `select ... from ... where ... limit`；登录失败路径不得开事务，
 * 因此事务桩一旦被调用就说明实现走错了分支。
 */
function createFakeDatabase(rows: readonly UserRow[]): Database {
  const limited = { where: () => ({ limit: async () => rows }) };
  const fake = {
    select: () => ({ from: () => limited }),
    transaction: async () => {
      throw new Error("登录失败路径不应开启事务");
    },
  };
  return fake as unknown as Database;
}

function userRow(id: string, emailNormalized: string, passwordHash: string): UserRow {
  const now = new Date("2026-12-15T00:00:00.000Z");
  return {
    id,
    emailNormalized,
    passwordHash,
    emailVerifiedAt: now,
    displayName: emailNormalized,
    permissionVersion: 1,
    createdAt: now,
    updatedAt: now,
  };
}

async function buildContext(options: {
  readonly rows?: readonly UserRow[];
  readonly loginEmailFailures?: number;
  readonly loginIpAttempts?: number;
}): Promise<{
  ctx: AuthContext;
  hasher: RecordingHasher;
  logger: ReturnType<typeof createRecordingLogger>;
}> {
  const hasher = createRecordingHasher();
  const logger = createRecordingLogger();
  const config = createAuthConfig({
    rateLimit: {
      loginEmailFailures: options.loginEmailFailures ?? 10,
      loginIpAttempts: options.loginIpAttempts ?? 20,
    },
  });
  const clock = (): Date => new Date("2026-12-15T00:00:00.000Z");
  const ctx = createAuthContext({
    db: createFakeDatabase(options.rows ?? []),
    config,
    hasher,
    logger,
    clock,
    limiter: createSlidingWindowLimiter({ windowMs: config.rateLimit.windowMs, clock }),
  });
  return { ctx, hasher, logger };
}

describe("登录失败的中性响应（02 §14.2、01 §8）", () => {
  it("未知邮箱与密码错误返回完全相同的码", async () => {
    const hasher = createRecordingHasher();
    const storedHash = await hasher.hash(PASSWORD);
    const known = userRow("u1", "known@example.test", storedHash);

    const knownRun = await buildContext({ rows: [known] });
    const unknownRun = await buildContext({ rows: [known] });

    const wrongPassword = await login(knownRun.ctx, {
      email: "known@example.test",
      password: `${PASSWORD}-wrong`,
      sourceIp: "10.0.0.1",
    });
    const unknownEmail = await login(unknownRun.ctx, {
      email: "nobody@example.test",
      password: PASSWORD,
      sourceIp: "10.0.0.2",
    });

    expect(wrongPassword.ok).toBe(false);
    expect(unknownEmail.ok).toBe(false);
    expect(wrongPassword).toEqual(unknownEmail);
    expect(wrongPassword.ok === false && wrongPassword.code).toBe(INVALID_CREDENTIALS);
  });

  it("未知邮箱同样执行一次哈希校验，目标是合法参数的 argon2id 串", async () => {
    const { ctx, hasher } = await buildContext({ rows: [] });

    await login(ctx, { email: "nobody@example.test", password: PASSWORD, sourceIp: "10.0.0.3" });

    expect(hasher.hashCalls).toHaveLength(1);
    expect(hasher.verifyCalls).toHaveLength(1);
    const verified = hasher.verifyCalls[0];
    expect(verified?.password).toBe(PASSWORD);
    expect(verified?.passwordHash).toBe("$argon2id$v=19$m=65536,t=3,p=1$c2FsdA$digest1");
    expect(isStorableHash(verified?.passwordHash ?? "", ctx.config.password)).toBe(true);
  });

  it("诱饵哈希只算一次，多次未知邮箱登录摊销为一次哈希 + 每次一次校验", async () => {
    const { ctx, hasher } = await buildContext({ rows: [] });

    await login(ctx, { email: "a@example.test", password: PASSWORD, sourceIp: "10.0.0.4" });
    await login(ctx, { email: "b@example.test", password: PASSWORD, sourceIp: "10.0.0.5" });
    await login(ctx, { email: "c@example.test", password: PASSWORD, sourceIp: "10.0.0.6" });

    expect(hasher.hashCalls).toHaveLength(1);
    expect(hasher.verifyCalls).toHaveLength(3);
  });

  it("失败日志只含业务码，不含密码、邮箱与会话令牌", async () => {
    const { ctx, hasher, logger } = await buildContext({ rows: [] });

    await login(ctx, { email: "nobody@example.test", password: PASSWORD, sourceIp: "10.0.0.7" });

    const serialized = JSON.stringify(logger.entries);
    expect(logger.entries).toHaveLength(1);
    expect(logger.entries[0]?.message).toBe("auth.login_failed");
    expect(serialized).not.toContain(PASSWORD);
    expect(serialized).not.toContain("nobody@example.test");
    expect(serialized).not.toContain(SESSION_COOKIE_NAME);
    expect(hasher.verifyCalls).toHaveLength(1);
  });

  it("邮箱失败次数达阈值后不再执行哈希校验，直接 429", async () => {
    const { ctx, hasher } = await buildContext({ rows: [], loginEmailFailures: 2 });

    const first = await login(ctx, {
      email: "nobody@example.test",
      password: PASSWORD,
      sourceIp: "10.0.0.8",
    });
    const second = await login(ctx, {
      email: "nobody@example.test",
      password: PASSWORD,
      sourceIp: "10.0.0.8",
    });
    const third = await login(ctx, {
      email: "nobody@example.test",
      password: PASSWORD,
      sourceIp: "10.0.0.8",
    });

    expect(first).toEqual({ ok: false, code: INVALID_CREDENTIALS });
    expect(second).toEqual({ ok: false, code: INVALID_CREDENTIALS });
    expect(third).toEqual({ ok: false, code: RATE_LIMITED });
    expect(hasher.verifyCalls).toHaveLength(2);
  });

  it("入参不合法返回 invalid_request，且不消耗哈希校验", async () => {
    const { ctx, hasher } = await buildContext({ rows: [] });

    const noPassword = await login(ctx, {
      email: "nobody@example.test",
      password: "",
      sourceIp: "10.0.0.9",
    });
    const badEmail = await login(ctx, {
      email: "not-an-email",
      password: PASSWORD,
      sourceIp: "10.0.0.9",
    });

    expect(noPassword).toEqual({ ok: false, code: INVALID_REQUEST });
    expect(badEmail).toEqual({ ok: false, code: INVALID_REQUEST });
    expect(hasher.verifyCalls).toHaveLength(0);
  });

  it("邮箱先归一化再校验：大小写与首尾空白不会被判成 invalid_request", async () => {
    const { ctx } = await buildContext({ rows: [] });

    const outcome = await login(ctx, {
      email: "  Known@Example.Test  ",
      password: PASSWORD,
      sourceIp: "10.0.0.10",
    });

    // 假库只回空行，因此这里走到「未知邮箱」分支；关键是它没有在形状校验就被拒。
    expect(outcome).toEqual({ ok: false, code: INVALID_CREDENTIALS });
  });
});
