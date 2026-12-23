import { describe, expect, it } from "vitest";

import { sessions, users } from "@db/schema";
import { changePassword, type ChangePasswordInput } from "@server/auth/change-password";
import { createAuthConfig } from "@server/auth/config";
import { createAuthContext, type AuthContext } from "@server/auth/context";
import { INVALID_CREDENTIALS, INVALID_REQUEST, UNAUTHENTICATED } from "@server/auth/error-codes";
import { UNUSABLE_PASSWORD_HASH, type PasswordHasher } from "@server/auth/password";
import { createSlidingWindowLimiter } from "@server/auth/rate-limit";
import type { Logger } from "@server/observability/logger";
import type { Database } from "@server/repositories";
import type { UserRow } from "@server/repositories/users";

const NOW = new Date("2026-12-15T00:00:00.000Z");
const OLD_PASSWORD = "correct horse battery";
const NEW_PASSWORD = "another long password";

interface RecordedUpdate {
  readonly table: "users" | "sessions" | "other";
  readonly values: Record<string, unknown>;
}

interface RecordingHasher extends PasswordHasher {
  readonly hashCalls: string[];
  readonly verifyCalls: Array<{ passwordHash: string; password: string }>;
}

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

function createRecordingLogger(): Logger & {
  readonly entries: Array<{
    readonly level: string;
    readonly message: string;
    readonly fields: unknown;
  }>;
} {
  const entries: Array<{
    readonly level: string;
    readonly message: string;
    readonly fields: unknown;
  }> = [];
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

interface FakeDatabase {
  readonly db: Database;
  readonly updates: RecordedUpdate[];
  readonly transactionCalls: () => number;
}

function createFakeDatabase(input: {
  readonly rows: readonly UserRow[];
  readonly updateUsersAffected?: number;
  readonly otherSessionsRevoked?: number;
}): FakeDatabase {
  const updates: RecordedUpdate[] = [];
  let transactionCalls = 0;

  const transaction = {
    update: (table: unknown) => ({
      set: (values: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            if (table === users) {
              updates.push({ table: "users", values });
              const affected = input.updateUsersAffected ?? 1;
              return affected === 0 ? [] : [{ id: input.rows[0]?.id ?? "u1" }];
            }
            if (table === sessions) {
              updates.push({ table: "sessions", values });
              return Array.from({ length: input.otherSessionsRevoked ?? 0 }, (_, index) => ({
                id: `s-${String(index)}`,
              }));
            }
            updates.push({ table: "other", values });
            return [];
          },
        }),
      }),
    }),
  };

  const limited = { where: () => ({ limit: async () => input.rows }) };
  const db = {
    select: () => ({ from: () => limited }),
    transaction: async <T>(body: (tx: typeof transaction) => Promise<T>): Promise<T> => {
      transactionCalls += 1;
      return body(transaction);
    },
  } as unknown as Database;

  return { db, updates, transactionCalls: () => transactionCalls };
}

function userRow(overrides: Partial<UserRow> = {}): UserRow {
  return {
    id: "u1",
    emailNormalized: "u1@example.test",
    passwordHash: "$argon2id$v=19$m=65536,t=3,p=1$c2FsdA$old",
    emailVerifiedAt: NOW,
    displayName: "u1",
    permissionVersion: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

async function buildContext(
  fake: FakeDatabase,
  hasherOverride?: RecordingHasher,
): Promise<{
  readonly ctx: AuthContext;
  readonly hasher: RecordingHasher;
  readonly logger: ReturnType<typeof createRecordingLogger>;
}> {
  const hasher = hasherOverride ?? createRecordingHasher();
  const logger = createRecordingLogger();
  const config = createAuthConfig();
  const clock = (): Date => NOW;
  const ctx = createAuthContext({
    db: fake.db,
    config,
    hasher,
    logger,
    clock,
    limiter: createSlidingWindowLimiter({ windowMs: config.rateLimit.windowMs, clock }),
  });
  return { ctx, hasher, logger };
}

function inputOf(overrides: Partial<ChangePasswordInput> = {}): ChangePasswordInput {
  return {
    currentPassword: OLD_PASSWORD,
    newPassword: NEW_PASSWORD,
    currentSessionId: "s-current",
    ...overrides,
  };
}

describe("修改密码服务（02 §14.2）", () => {
  it("成功：校验当前密码、Argon2id 重新哈希、更新 password_hash 并撤销其他会话", async () => {
    const hasher = createRecordingHasher();
    const oldHash = await hasher.hash(OLD_PASSWORD);
    const fake = createFakeDatabase({
      rows: [userRow({ passwordHash: oldHash })],
      otherSessionsRevoked: 2,
    });
    const { ctx, logger } = await buildContext(fake, hasher);

    const outcome = await changePassword(ctx, "u1", inputOf());

    expect(outcome).toEqual({ ok: true, value: { userId: "u1", revokedSessions: 2 } });
    expect(hasher.verifyCalls).toEqual([{ passwordHash: oldHash, password: OLD_PASSWORD }]);
    expect(hasher.hashCalls).toEqual([OLD_PASSWORD, NEW_PASSWORD]);
    expect(fake.updates.map((update) => update.table)).toEqual(["users", "sessions"]);
    const userUpdate = fake.updates[0];
    expect(userUpdate?.values["updatedAt"]).toEqual(NOW);
    expect(userUpdate?.values["passwordHash"]).not.toBe(oldHash);
    expect(String(userUpdate?.values["passwordHash"])).toMatch(/^\$argon2id\$/);
    expect(fake.updates[1]?.values).toEqual({ revokedAt: NOW });
    expect(logger.entries).toHaveLength(1);
    expect(logger.entries[0]?.message).toBe("auth.password_changed");
    expect(JSON.stringify(logger.entries)).not.toContain(OLD_PASSWORD);
    expect(JSON.stringify(logger.entries)).not.toContain(NEW_PASSWORD);
  });

  it("当前密码错误返回 invalid_credentials，不哈希新密码、不开事务", async () => {
    const hasher = createRecordingHasher();
    const oldHash = await hasher.hash(OLD_PASSWORD);
    const fake = createFakeDatabase({ rows: [userRow({ passwordHash: oldHash })] });
    const { ctx } = await buildContext(fake);

    const outcome = await changePassword(
      ctx,
      "u1",
      inputOf({ currentPassword: `${OLD_PASSWORD}-wrong` }),
    );

    expect(outcome).toEqual({ ok: false, code: INVALID_CREDENTIALS });
    expect(hasher.hashCalls).toEqual([OLD_PASSWORD]);
    expect(fake.transactionCalls()).toBe(0);
    expect(fake.updates).toHaveLength(0);
  });

  it("新密码不合规（过短 / 含控制字符）返回 invalid_request，不校验密码", async () => {
    const hasher = createRecordingHasher();
    const oldHash = await hasher.hash(OLD_PASSWORD);
    const fake = createFakeDatabase({ rows: [userRow({ passwordHash: oldHash })] });
    const { ctx } = await buildContext(fake);

    const tooShort = await changePassword(ctx, "u1", inputOf({ newPassword: "short" }));
    const control = await changePassword(
      ctx,
      "u1",
      inputOf({ newPassword: "valid length\u0000password" }),
    );

    expect(tooShort).toEqual({ ok: false, code: INVALID_REQUEST });
    expect(control).toEqual({ ok: false, code: INVALID_REQUEST });
    expect(hasher.verifyCalls).toHaveLength(0);
    expect(fake.transactionCalls()).toBe(0);
  });

  it("会话指向的账号缺失返回 unauthenticated；哨兵密码行按 invalid_credentials 处理", async () => {
    const missingFake = createFakeDatabase({ rows: [] });
    const missing = await buildContext(missingFake);
    expect(await changePassword(missing.ctx, "u-missing", inputOf())).toEqual({
      ok: false,
      code: UNAUTHENTICATED,
    });

    const sentinelFake = createFakeDatabase({
      rows: [userRow({ passwordHash: UNUSABLE_PASSWORD_HASH })],
    });
    const sentinelPassword = await buildContext(sentinelFake);
    expect(await changePassword(sentinelPassword.ctx, "u1", inputOf())).toEqual({
      ok: false,
      code: INVALID_CREDENTIALS,
    });
    expect(sentinelPassword.hasher.verifyCalls).toHaveLength(0);
  });
});
