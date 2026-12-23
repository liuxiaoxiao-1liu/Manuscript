/**
 * users.password_hash NOT NULL 迁移收紧（02 §14.2）。
 *
 * 覆盖：存量空值回填的哨兵值无法登录（invalid_credentials）、
 * schema 约束拒绝 NULL、库内不存在 NULL 行。
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import type { DatabaseHandle } from "@db/client";
import { users } from "@db/schema";
import {
  INVALID_CREDENTIALS,
  UNUSABLE_PASSWORD_HASH,
  createAuthContext,
  login,
  register,
} from "@server/auth";
import type { Logger } from "@server/observability/logger";

import { probeDatabase, reportSkip } from "../support/database";
import { cleanupAuthPrefix, connectAuthDatabase, createAuthPrefix, emailFor } from "./support";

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

suite("password_hash NOT NULL 迁移与哨兵值（02 §14.2）", () => {
  const prefix = createAuthPrefix("password-hash");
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

  it("哨兵密码行登录返回 invalid_credentials", async () => {
    const email = emailFor(prefix, "sentinel");
    const userId = `${prefix}-sentinel-user`;
    await database().db.insert(users).values({
      id: userId,
      emailNormalized: email,
      passwordHash: UNUSABLE_PASSWORD_HASH,
      displayName: "sentinel",
      emailVerifiedAt: new Date(),
    });

    const outcome = await login(context(), {
      email,
      password: PASSWORD,
      sourceIp: `${prefix}-ip`,
    });

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.code).toBe(INVALID_CREDENTIALS);
    }

    const row = await database().db.select().from(users).where(eq(users.id, userId));
    expect(row[0]?.passwordHash).toBe(UNUSABLE_PASSWORD_HASH);
  });

  it("schema 约束拒绝 password_hash 为 NULL 的写入", async () => {
    const userId = `${prefix}-null-user`;
    let caught: unknown;
    try {
      await database().pool.query(
        `insert into "public"."users" (id, email_normalized, password_hash, display_name)
         values ($1, $2, null, $3)`,
        [userId, emailFor(prefix, "null"), "null-user"],
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect((caught as { code?: string }).code).toBe("23502");
  });

  it("迁移后库内不存在 password_hash 为 NULL 的存量行", async () => {
    const result = await database().pool.query(
      `select count(*)::int as total from "public"."users" where password_hash is null`,
    );
    const total = (result.rows[0] as { total?: number } | undefined)?.total ?? 0;
    expect(total).toBe(0);
  });

  it("新用户注册落库带 argon2id 哈希", async () => {
    const email = emailFor(prefix, "register");
    const outcome = await register(context(), {
      email,
      password: PASSWORD,
      sourceIp: `${prefix}-ip-register`,
    });

    expect(outcome.ok).toBe(true);
    const row = await database().db.select().from(users).where(eq(users.emailNormalized, email));
    expect(row[0]?.passwordHash.startsWith("$argon2id$v=19$m=65536,t=3,p=1$")).toBe(true);
  });
});
