import { listReceivedInvitations } from "@server/services";

import { createApiRoute } from "../_lib/route-handler";
import { parseListQuery } from "../projects/_lib/read-params";
import { resolveRequestActor } from "../projects/_lib/read-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handler = createApiRoute(async ({ request }) => {
  const userId = await resolveRequestActor(request);
  if (userId === null) {
    // 跨项目视图的未登录口径由服务层给出 401 unauthenticated（02 §11）。
    await listReceivedInvitations(null);
    return { status: 200, body: null };
  }
  const query = parseListQuery(request);
  const result = await listReceivedInvitations(userId, query);
  return { status: 200, body: result };
});

export async function GET(request: Request): Promise<Response> {
  return handler(request);
}
