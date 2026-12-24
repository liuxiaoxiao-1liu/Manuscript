import type { PoolClient } from "pg";

import { getServiceDatabaseHandle } from "@server/services";

import { createApiRoute } from "../../_lib/route-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 07 §5：readiness 查关键依赖且带超时，避免依赖抖动拖住探针。
const READINESS_TIMEOUT_MS = 1500;
const READY_BODY = { status: "ready" } as const;
const UNAVAILABLE_BODY = { status: "unavailable" } as const;

async function probeDatabase(timeoutMs: number): Promise<boolean> {
  let client: PoolClient | undefined;
  try {
    // 复用服务层单例池，不另建第二套连接；SET LOCAL statement_timeout 让数据库侧真正取消慢查询，
    // 而不是只丢弃 Promise 让连接继续被占用。
    client = await getServiceDatabaseHandle().pool.connect();
    await client.query("BEGIN");
    await client.query(`SET LOCAL statement_timeout = ${Math.max(1, Math.trunc(timeoutMs))}`);
    await client.query("SELECT 1");
    await client.query("ROLLBACK");
    return true;
  } catch {
    if (client !== undefined) {
      await client.query("ROLLBACK").catch(() => undefined);
    }
    // 对外只暴露 503 与固定状态，内部原因不进响应体（07 §4）。
    return false;
  } finally {
    client?.release();
  }
}

export const GET = createApiRoute(async () => {
  const ready = await probeDatabase(READINESS_TIMEOUT_MS);
  return ready ? { status: 200, body: READY_BODY } : { status: 503, body: UNAVAILABLE_BODY };
});
