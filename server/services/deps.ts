/**
 * 只读服务层的装配点：数据库、游标密钥、时钟。
 *
 * 07 §5：连接池有上限且只装配一次；07 §10：时钟可注入，测试不依赖真实时间。
 * 密钥一律从 `getConfig()` 读取，业务代码不直连 `process.env`（eslint 亦禁止）。
 */
import { createDatabase, type DatabaseHandle } from "@db/client";
import { getConfig } from "@server/config";
import type { Database, Executor } from "@server/repositories";

let cachedHandle: DatabaseHandle | null = null;

export function getServiceDatabaseHandle(): DatabaseHandle {
  cachedHandle ??= createDatabase(getConfig().DATABASE_URL, getConfig().DB_POOL_MAX);
  return cachedHandle;
}

export function getServiceDatabase(): Executor {
  return getServiceDatabaseHandle().db;
}

/**
 * 写命令专用：drizzle 的 db 句柄在运行时同时具备只读执行器与事务能力，
 * 类型上 `Executor` 只暴露只读面，这里集中转换一次，避免各命令文件散落 `as Database`。
 */
export function getServiceDatabaseForWrite(): Database {
  return getServiceDatabaseHandle().db as Database;
}

/** 07 §5 优雅退出：进程退出前显式关闭池，不依赖 GC。 */
export async function closeServiceDatabase(): Promise<void> {
  const handle = cachedHandle;
  cachedHandle = null;
  if (handle !== null) {
    await handle.pool.end();
  }
}

export interface ReadServiceDeps {
  /** 池上直查或测试库；写操作不在本层出现，因此只需要执行器。 */
  readonly executor?: Executor;
  /** 02 §10 游标 / snapshot_token 的签名密钥，缺省取 `getConfig().CURSOR_SECRET`。 */
  readonly secret?: string;
  readonly now?: Date;
}

export function resolveExecutor(deps: ReadServiceDeps = {}): Executor {
  return deps.executor ?? getServiceDatabase();
}

export function resolveSecret(deps: ReadServiceDeps = {}): string {
  return deps.secret ?? getConfig().CURSOR_SECRET;
}

export function resolveNow(deps: ReadServiceDeps = {}): Date {
  return deps.now ?? new Date();
}
