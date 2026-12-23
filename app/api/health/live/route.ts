import { createApiRoute } from "../../_lib/route-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LIVE_BODY = { status: "ok" } as const;

// 07 §5：liveness 只看进程是否存活，不查数据库等外部依赖。
export const GET = createApiRoute(() => ({
  status: 200,
  body: LIVE_BODY,
}));
