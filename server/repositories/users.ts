import { eq, sql } from "drizzle-orm";

import { users } from "../../db/schema";
import type { Executor, Transaction } from "./db-types";

// 02 §14.1：账号是全局的，登录与唯一键都走 email_normalized；
// 仓储只回数据事实，密码校验、错误码映射在 server/auth（07 §3 分层）。
const userColumns = {
  id: users.id,
  emailNormalized: users.emailNormalized,
  passwordHash: users.passwordHash,
  emailVerifiedAt: users.emailVerifiedAt,
  displayName: users.displayName,
  permissionVersion: users.permissionVersion,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
} as const;

export interface UserRow {
  readonly id: string;
  readonly emailNormalized: string;
  /** 02 §14.2：不可登录的存量行由迁移写入哨兵值，登录路径按「凭据不匹配」处理。 */
  readonly passwordHash: string;
  readonly emailVerifiedAt: Date | null;
  readonly displayName: string;
  readonly permissionVersion: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface InsertUserInput {
  readonly id: string;
  readonly emailNormalized: string;
  readonly displayName: string;
  readonly passwordHash: string;
  readonly emailVerifiedAt: Date;
}

/**
 * 重复邮箱不在这里预检：并发注册下「先查后插」必然漏判（07 §8.2）。
 * 冲突以 `users_email_normalized_uq` 的唯一索引为唯一裁决，由调用方转成业务结果。
 */
export async function insertUser(
  transaction: Transaction,
  input: InsertUserInput,
): Promise<UserRow> {
  const rows = await transaction.insert(users).values(input).returning(userColumns);
  const row = rows[0];
  if (row === undefined) {
    throw new Error("插入用户未返回行");
  }
  return row;
}

export async function findUserByEmail(
  executor: Executor,
  emailNormalized: string,
): Promise<UserRow | null> {
  const rows = await executor
    .select(userColumns)
    .from(users)
    .where(eq(users.emailNormalized, emailNormalized))
    .limit(1);
  return rows[0] ?? null;
}

export async function findUserById(executor: Executor, userId: string): Promise<UserRow | null> {
  const rows = await executor.select(userColumns).from(users).where(eq(users.id, userId)).limit(1);
  return rows[0] ?? null;
}

// 01 §7：权限变化时原子递增并返回最新值；单条 UPDATE 避免并发下的读改写丢更新。
export async function incrementPermissionVersion(
  transaction: Transaction,
  userId: string,
): Promise<number> {
  const rows = await transaction
    .update(users)
    .set({ permissionVersion: sql`${users.permissionVersion} + 1` })
    .where(eq(users.id, userId))
    .returning({ permissionVersion: users.permissionVersion });
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`递增 permission_version 失败：用户不存在 ${userId}`);
  }
  return row.permissionVersion;
}

/** 02 §14.2：参数升级时在登录成功路径上重算哈希；返回影响行数供调用方核对。 */
export async function updatePasswordHash(
  transaction: Transaction,
  input: { readonly userId: string; readonly passwordHash: string; readonly updatedAt: Date },
): Promise<number> {
  const rows = await transaction
    .update(users)
    .set({ passwordHash: input.passwordHash, updatedAt: input.updatedAt })
    .where(eq(users.id, input.userId))
    .returning({ id: users.id });
  return rows.length;
}
