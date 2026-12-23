import { randomUUID } from "node:crypto";

import { inArray, like } from "drizzle-orm";

import { createDatabase, type DatabaseHandle } from "@db/client";
import { sessions, users } from "@db/schema";
import type { Database } from "@server/repositories";

/**
 * 认证集成测试的共享工具（07 §10：自建数据、唯一前缀、用例内清理）。
 *
 * 用户 ID 是随机 UUID，因此清理按「邮箱前缀」反查 ID，再按 ID 删会话与用户；
 * 不能按 ID 前缀清理，也不能依赖固定账号。
 */
export function createAuthPrefix(label: string): string {
  return `it-auth-${label}-${randomUUID()}`;
}

export function emailFor(prefix: string, label: string): string {
  return `${prefix}-${label}@example.test`;
}

export function connectAuthDatabase(url: string): DatabaseHandle {
  return createDatabase(url, 6);
}

export async function cleanupAuthPrefix(db: Database, prefix: string): Promise<void> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(like(users.emailNormalized, `${prefix}%`));
  const ids = rows.map((row) => row.id);
  if (ids.length === 0) {
    return;
  }
  await db.delete(sessions).where(inArray(sessions.userId, ids));
  await db.delete(users).where(inArray(users.id, ids));
}

export async function countSessionsForUser(db: Database, userId: string): Promise<number> {
  const rows = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(inArray(sessions.userId, [userId]));
  return rows.length;
}

export function daysFromNow(reference: Date, days: number): Date {
  return new Date(reference.getTime() + days * 24 * 60 * 60 * 1000);
}
