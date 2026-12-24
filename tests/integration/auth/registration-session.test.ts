import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { count, eq, like } from "drizzle-orm";

import type { DatabaseHandle } from "@db/client";
import { sessions, users } from "@db/schema";
import {
  DEFAULT_AUTH_CONFIG,
  INVALID_REQUEST,
  UNAUTHENTICATED,
  createArgon2Hasher,
  createAuthConfig,
  createAuthContext,
  getCurrentSession,
  login,
  logout,
  register,
  sha256Hex,
  validateSession,
  type IssuedSession,
} from "@server/auth";
import { silentLogger } from "../../support/silent-logger";
import { FORBIDDEN } from "@server/repositories";
import { findSessionByTokenHash } from "@server/repositories/sessions";
import { findUserByEmail } from "@server/repositories/users";

import { probeDatabase, reportSkip } from "../support/database";
import { cleanupAuthPrefix, connectAuthDatabase, createAuthPrefix, emailFor } from "./support";

// 02 §14.1 / §14.3：注册即写 email_verified_at 并建会话；会话只存哈希、绝对 30 天、登出撤销。
const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const PASSWORD = "correct horse battery";

suite("注册与会话（02 §14.1、§14.3）", () => {
  const prefix = createAuthPrefix("register");
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  function context() {
    return createAuthContext({ db: database().db, logger: silentLogger });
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

  async function registered(label: string): Promise<IssuedSession> {
    const outcome = await register(context(), {
      email: emailFor(prefix, label),
      password: PASSWORD,
      sourceIp: `${prefix}-ip`,
    });
    if (!outcome.ok) {
      throw new Error(`注册失败：${outcome.code}`);
    }
    return outcome.value;
  }

  async function countUsersInPrefix(): Promise<number> {
    const rows = await database()
      .db.select({ total: count() })
      .from(users)
      .where(like(users.emailNormalized, `${prefix}%`));
    return rows[0]?.total ?? 0;
  }

  it("注册写入 email_verified_at，返回会话与 CSRF 令牌，库中只落哈希", async () => {
    const email = emailFor(prefix, "hash");
    const beforeRegister = Date.now();
    const outcome = await register(context(), {
      email: `  ${email.toUpperCase()}  `,
      password: PASSWORD,
      sourceIp: `${prefix}-ip`,
    });
    const afterRegister = Date.now();

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) {
      return;
    }
    const issued = outcome.value;

    expect(Buffer.from(issued.sessionToken, "base64url").length).toBe(32);
    expect(Buffer.from(issued.csrfToken, "base64url").length).toBe(32);
    expect(issued.sessionToken).not.toBe(issued.csrfToken);

    const issuedAt = issued.expiresAt.getTime() - DEFAULT_AUTH_CONFIG.session.absoluteTtlMs;
    expect(issuedAt).toBeGreaterThanOrEqual(beforeRegister);
    expect(issuedAt).toBeLessThanOrEqual(afterRegister);

    const user = await findUserByEmail(database().db, email);
    expect(user?.id).toBe(issued.userId);
    expect(user?.emailNormalized).toBe(email);
    expect(user?.emailVerifiedAt).not.toBeNull();
    expect(user?.passwordHash?.startsWith("$argon2id$v=19$m=65536,t=3,p=1$")).toBe(true);
    expect(user?.passwordHash).not.toContain(PASSWORD);

    const row = await findSessionByTokenHash(database().db, sha256Hex(issued.sessionToken));
    expect(row?.id).toBe(issued.sessionId);
    expect(row?.userId).toBe(issued.userId);
    expect(row?.tokenHash).toBe(sha256Hex(issued.sessionToken));
    expect(row?.tokenHash).not.toBe(issued.sessionToken);
    expect(row?.csrfTokenHash).toBe(sha256Hex(issued.csrfToken));
    expect(row?.revokedAt).toBeNull();

    const validated = await validateSession(context(), { token: issued.sessionToken });
    expect(validated).toEqual({
      ok: true,
      value: { sessionId: issued.sessionId, userId: issued.userId, expiresAt: issued.expiresAt },
    });
  });

  it("重复邮箱（含大小写与空白变体）返回 invalid_request，且不新增用户", async () => {
    const email = emailFor(prefix, "duplicate");
    const first = await register(context(), {
      email,
      password: PASSWORD,
      sourceIp: `${prefix}-ip`,
    });
    expect(first.ok).toBe(true);
    const before = await countUsersInPrefix();

    const duplicate = await register(context(), {
      email: ` ${email.toUpperCase()} `,
      password: "another valid long password",
      sourceIp: `${prefix}-ip`,
    });

    expect(duplicate).toEqual({ ok: false, code: INVALID_REQUEST });
    expect(await countUsersInPrefix()).toBe(before);
  });

  it("密码长度 11 与 129 码点返回 invalid_request，且不建账号", async () => {
    const before = await countUsersInPrefix();

    const tooShort = await register(context(), {
      email: emailFor(prefix, "short"),
      password: "a".repeat(11),
      sourceIp: `${prefix}-ip`,
    });
    const tooLong = await register(context(), {
      email: emailFor(prefix, "long"),
      password: "a".repeat(129),
      sourceIp: `${prefix}-ip`,
    });

    expect(tooShort).toEqual({ ok: false, code: INVALID_REQUEST });
    expect(tooLong).toEqual({ ok: false, code: INVALID_REQUEST });
    expect(await countUsersInPrefix()).toBe(before);
  });

  it("伪造或空会话令牌返回 unauthenticated", async () => {
    const forged = await validateSession(context(), { token: "not-a-real-token" });
    const empty = await validateSession(context(), { token: "" });
    const missing = await validateSession(context(), { token: undefined });

    expect(forged).toEqual({ ok: false, code: UNAUTHENTICATED });
    expect(empty).toEqual({ ok: false, code: UNAUTHENTICATED });
    expect(missing).toEqual({ ok: false, code: UNAUTHENTICATED });
  });

  it("会话过期后返回 unauthenticated（不靠 sleep，直接改 expires_at）", async () => {
    const issued = await registered("expired");
    const past = new Date(0);

    await database()
      .db.update(sessions)
      .set({ expiresAt: past })
      .where(eq(sessions.id, issued.sessionId));

    expect(await validateSession(context(), { token: issued.sessionToken })).toEqual({
      ok: false,
      code: UNAUTHENTICATED,
    });
    expect(await getCurrentSession(context(), { token: issued.sessionToken })).toEqual({
      ok: false,
      code: UNAUTHENTICATED,
    });
  });

  it("登出：缺 CSRF 与错 CSRF 都返回 forbidden，会话不被撤销", async () => {
    const issued = await registered("logout-csrf");
    const ctx = context();

    const missing = await logout(ctx, { token: issued.sessionToken, csrfToken: undefined });
    const wrong = await logout(ctx, { token: issued.sessionToken, csrfToken: "x".repeat(43) });

    expect(missing).toEqual({ ok: false, code: FORBIDDEN });
    expect(wrong).toEqual({ ok: false, code: FORBIDDEN });

    const row = await findSessionByTokenHash(database().db, sha256Hex(issued.sessionToken));
    expect(row?.revokedAt).toBeNull();
    expect(await validateSession(ctx, { token: issued.sessionToken })).toMatchObject({ ok: true });
  });

  it("正确 CSRF 登出后会话立即失效，行保留且 revoked_at 非空", async () => {
    const issued = await registered("logout-ok");
    const ctx = context();

    const beforeLogout = Date.now();
    const done = await logout(ctx, {
      token: issued.sessionToken,
      csrfToken: issued.csrfToken,
    });
    const afterLogout = Date.now();
    expect(done).toEqual({ ok: true, value: { sessionId: issued.sessionId } });

    expect(await validateSession(ctx, { token: issued.sessionToken })).toEqual({
      ok: false,
      code: UNAUTHENTICATED,
    });
    const row = await findSessionByTokenHash(database().db, sha256Hex(issued.sessionToken));
    expect(row).not.toBeNull();
    expect(row?.revokedAt).toBeInstanceOf(Date);
    const revokedAt = row?.revokedAt?.getTime() ?? 0;
    expect(revokedAt).toBeGreaterThanOrEqual(beforeLogout);
    expect(revokedAt).toBeLessThanOrEqual(afterLogout);

    // 已撤销的会话再登出：先判身份，仍按 401。
    expect(await logout(ctx, { token: issued.sessionToken, csrfToken: issued.csrfToken })).toEqual({
      ok: false,
      code: UNAUTHENTICATED,
    });
  });

  it("登录成功时把弱参数哈希升级为当前参数（02 §14.2）", async () => {
    const email = emailFor(prefix, "rehash");
    const weak = createArgon2Hasher(
      createAuthConfig({ password: { memoryCost: 19_456, timeCost: 2 } }).password,
    );
    const weakHash = await weak.hash(PASSWORD);
    expect(weakHash.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")).toBe(true);

    await database()
      .db.insert(users)
      .values({
        id: `${prefix}-rehash-user`,
        emailNormalized: email,
        displayName: "rehash",
        passwordHash: weakHash,
        emailVerifiedAt: new Date(),
      });

    const outcome = await login(context(), {
      email,
      password: PASSWORD,
      sourceIp: `${prefix}-ip`,
    });
    expect(outcome.ok).toBe(true);

    const user = await findUserByEmail(database().db, email);
    expect(user?.passwordHash?.startsWith("$argon2id$v=19$m=65536,t=3,p=1$")).toBe(true);
    expect(user?.passwordHash).not.toBe(weakHash);
  });

  it("会话查询返回同一确定性派生 CSRF 令牌，不轮换且不写库", async () => {
    const issued = await registered("csrf-stable");
    const ctx = context();

    const first = await getCurrentSession(ctx, { token: issued.sessionToken });
    const second = await getCurrentSession(ctx, { token: issued.sessionToken });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) {
      return;
    }
    expect(first.value.userId).toBe(issued.userId);
    expect(first.value.sessionId).toBe(issued.sessionId);
    expect(first.value.csrfToken).toBe(issued.csrfToken);
    expect(second.value.csrfToken).toBe(issued.csrfToken);

    const row = await findSessionByTokenHash(database().db, sha256Hex(issued.sessionToken));
    expect(row?.csrfTokenHash).toBe(sha256Hex(issued.csrfToken));

    const done = await logout(ctx, {
      token: issued.sessionToken,
      csrfToken: second.value.csrfToken,
    });
    expect(done).toEqual({ ok: true, value: { sessionId: issued.sessionId } });
  });

  it("旧会话哈希不是派生值时，首次会话查询一次性迁移，旧随机令牌随即失效", async () => {
    const issued = await registered("csrf-migrate");
    const ctx = context();
    const legacyToken = "legacy-random-csrf-token-value-0000000000";
    await database()
      .db.update(sessions)
      .set({ csrfTokenHash: sha256Hex(legacyToken) })
      .where(eq(sessions.id, issued.sessionId));

    const current = await getCurrentSession(ctx, { token: issued.sessionToken });
    expect(current.ok).toBe(true);
    if (!current.ok) {
      return;
    }
    expect(current.value.csrfToken).toBe(issued.csrfToken);
    const row = await findSessionByTokenHash(database().db, sha256Hex(issued.sessionToken));
    expect(row?.csrfTokenHash).toBe(sha256Hex(issued.csrfToken));

    const withLegacy = await logout(ctx, {
      token: issued.sessionToken,
      csrfToken: legacyToken,
    });
    expect(withLegacy).toEqual({ ok: false, code: FORBIDDEN });
  });
});
