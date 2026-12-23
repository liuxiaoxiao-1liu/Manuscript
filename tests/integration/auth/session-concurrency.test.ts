import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import {
  UNAUTHENTICATED,
  createAuthContext,
  login,
  logout,
  register,
  revokeSession,
  rotateSession,
  validateSession,
  type IssuedSession,
} from "@server/auth";
import type { Logger } from "@server/observability/logger";

import { probeDatabase, reportSkip } from "../support/database";
import {
  cleanupAuthPrefix,
  connectAuthDatabase,
  countSessionsForUser,
  createAuthPrefix,
  emailFor,
} from "./support";

// 02 §14.3：多设备各自独立、登录即新建会话行、轮换撤销旧会话；
// 并发用例只断言「仅一个生效」，不使用 sleep（07 §10）。
const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const PASSWORD = "correct horse battery";

interface LogEntry {
  readonly message: string;
  readonly fields: Record<string, unknown> | undefined;
}

function createRecordingLogger(): Logger & { readonly entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  const push = () => (message: string, fields?: Record<string, unknown>) => {
    entries.push({ message, fields });
  };
  return { entries, debug: push(), info: push(), warn: push(), error: push() };
}

suite("会话轮换与多设备（02 §14.3）", () => {
  const prefix = createAuthPrefix("session");
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  function context(logger?: Logger) {
    return createAuthContext({ db: database().db, logger: logger ?? createRecordingLogger() });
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

  async function seedAccount(label: string): Promise<{ email: string; issuer: IssuedSession }> {
    const email = emailFor(prefix, label);
    const outcome = await register(context(), {
      email,
      password: PASSWORD,
      sourceIp: `${prefix}-ip`,
    });
    if (!outcome.ok) {
      throw new Error(`注册失败：${outcome.code}`);
    }
    return { email, issuer: outcome.value };
  }

  it("多设备独立：登出一台不影响另一台", async () => {
    const ctx = context();
    const { email, issuer } = await seedAccount("multi-device");

    const second = await login(ctx, { email, password: PASSWORD, sourceIp: `${prefix}-ip-2` });
    expect(second.ok).toBe(true);
    if (!second.ok) {
      return;
    }

    expect(second.value.sessionToken).not.toBe(issuer.sessionToken);
    expect(new Set([second.value.sessionId, issuer.sessionId]).size).toBe(2);

    expect(await validateSession(ctx, { token: issuer.sessionToken })).toMatchObject({ ok: true });
    expect(await validateSession(ctx, { token: second.value.sessionToken })).toMatchObject({
      ok: true,
    });

    const out = await logout(ctx, {
      token: second.value.sessionToken,
      csrfToken: second.value.csrfToken,
    });
    expect(out).toEqual({ ok: true, value: { sessionId: second.value.sessionId } });

    expect(await validateSession(ctx, { token: second.value.sessionToken })).toEqual({
      ok: false,
      code: UNAUTHENTICATED,
    });
    expect(await validateSession(ctx, { token: issuer.sessionToken })).toMatchObject({ ok: true });
  });

  it("并发登录各自新建会话行，令牌互不相同且都可用", async () => {
    const ctx = context();
    const { email, issuer } = await seedAccount("concurrent-login");

    const [first, second] = await Promise.all([
      login(ctx, { email, password: PASSWORD, sourceIp: `${prefix}-ip-a` }),
      login(ctx, { email, password: PASSWORD, sourceIp: `${prefix}-ip-b` }),
    ]);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) {
      return;
    }

    expect(first.value.sessionToken).not.toBe(second.value.sessionToken);
    expect(await countSessionsForUser(database().db, issuer.userId)).toBe(3);
    expect(await validateSession(ctx, { token: first.value.sessionToken })).toMatchObject({
      ok: true,
    });
    expect(await validateSession(ctx, { token: second.value.sessionToken })).toMatchObject({
      ok: true,
    });
  });

  it("并发轮换同一会话：只有一个成功，另一个返回 unauthenticated", async () => {
    const ctx = context();
    const { issuer } = await seedAccount("concurrent-rotate");

    const results = await Promise.all([
      rotateSession(ctx, { token: issuer.sessionToken }),
      rotateSession(ctx, { token: issuer.sessionToken }),
    ]);

    const succeeded = results.filter((result) => result.ok);
    const failed = results.filter((result) => !result.ok);

    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toEqual({ ok: false, code: UNAUTHENTICATED });

    const rotated = succeeded[0];
    if (rotated === undefined || !rotated.ok) {
      return;
    }
    expect(rotated.value.sessionToken).not.toBe(issuer.sessionToken);
    expect(await validateSession(ctx, { token: issuer.sessionToken })).toEqual({
      ok: false,
      code: UNAUTHENTICATED,
    });
    expect(await validateSession(ctx, { token: rotated.value.sessionToken })).toMatchObject({
      ok: true,
    });
  });

  it("revokeSession 对已撤销会话返回 unauthenticated", async () => {
    const ctx = context();
    const { issuer } = await seedAccount("revoke-twice");

    expect(await revokeSession(ctx, { token: issuer.sessionToken })).toEqual({
      ok: true,
      value: { sessionId: issuer.sessionId },
    });
    expect(await revokeSession(ctx, { token: issuer.sessionToken })).toEqual({
      ok: false,
      code: UNAUTHENTICATED,
    });
  });

  it("登录成功日志只含身份 ID，不含密码与会话令牌", async () => {
    const logger = createRecordingLogger();
    const ctx = context(logger);
    const { email } = await seedAccount("logging");

    const outcome = await login(ctx, { email, password: PASSWORD, sourceIp: `${prefix}-ip` });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) {
      return;
    }

    const serialized = JSON.stringify(logger.entries);
    expect(logger.entries.map((entry) => entry.message)).toContain("auth.login");
    expect(serialized).not.toContain(PASSWORD);
    expect(serialized).not.toContain(outcome.value.sessionToken);
    expect(serialized).not.toContain(outcome.value.csrfToken);
    expect(serialized).not.toContain(email);
  });
});
