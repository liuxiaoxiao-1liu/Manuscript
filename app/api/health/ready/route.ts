import { createDatabase, type DatabaseHandle } from "@db/client";
import { getConfig } from "@server/config";

import { createApiRoute } from "../../_lib/route-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 07 §5：readiness 查关键依赖且带超时，避免依赖抖动拖住探针。
const READINESS_TIMEOUT_MS = 1500;
const READY_BODY = { status: "ready" } as const;
const UNAVAILABLE_BODY = { status: "unavailable" } as const;

let cachedHandle: DatabaseHandle | null = null;

function database(): DatabaseHandle {
  if (cachedHandle === null) {
    const config = getConfig();
    cachedHandle = createDatabase(config.DATABASE_URL, config.DB_POOL_MAX);
  }
  return cachedHandle;
}

async function probeDatabase(timeoutMs: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      database().pool.query("select 1"),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("readiness probe timed out")), timeoutMs);
      }),
    ]);
    return true;
  } catch {
    // 对外只暴露 503 与固定状态，内部原因不进响应体（07 §4）。
    return false;
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export const GET = createApiRoute(async () => {
  const ready = await probeDatabase(READINESS_TIMEOUT_MS);
  return ready ? { status: 200, body: READY_BODY } : { status: 503, body: UNAVAILABLE_BODY };
});
