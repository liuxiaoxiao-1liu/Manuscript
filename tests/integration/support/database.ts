import { Pool } from "pg";

import { createDatabase, type DatabaseHandle } from "@db/client";

export type DatabaseProbe =
  | { readonly available: true; readonly url: string }
  | { readonly available: false; readonly reason: string };

// 07 §10：集成测试用真实库，但数据库不可用时必须显式 skip 并说明原因，不允许静默通过。
export async function probeDatabase(url: string | undefined): Promise<DatabaseProbe> {
  if (url === undefined || url.trim().length === 0) {
    return { available: false, reason: "未设置 DATABASE_URL，集成测试需要真实 PostgreSQL" };
  }
  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 3000 });
  try {
    await pool.query("select 1");
    return { available: true, url };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { available: false, reason: `数据库不可用（${detail}）` };
  } finally {
    await pool.end();
  }
}

// 并发用例需要至少两条连接：一个事务持锁等待，另一个事务才能推进。
export function connectTestDatabase(url: string): DatabaseHandle {
  return createDatabase(url, 4);
}

export function reportSkip(probe: DatabaseProbe): void {
  if (!probe.available) {
    process.stdout.write(`[integration] 跳过：${probe.reason}\n`);
  }
}

// outbox 领取是全局队列（02 §6 没有按业务前缀过滤的语义），多个测试文件并发跑会互相
// 领走对方的行。用会话级 advisory lock 把「碰 outbox 的用例文件」串起来，
// 而不是靠 sleep 或改生产签名来迁就测试。
const TEST_SERIALIZATION_KEY = 20261215;

export async function acquireSerializationLock(
  handle: DatabaseHandle,
): Promise<() => Promise<void>> {
  const client = await handle.pool.connect();
  await client.query("select pg_advisory_lock($1)", [TEST_SERIALIZATION_KEY]);
  return async () => {
    try {
      await client.query("select pg_advisory_unlock($1)", [TEST_SERIALIZATION_KEY]);
    } finally {
      client.release();
    }
  };
}
