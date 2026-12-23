import { getConfig } from "@server/config";
import { listMyProjects } from "@server/services";

import { createApiRoute } from "../_lib/route-handler";
import { parseListQuery } from "../projects/_lib/read-params";
import { resolveRequestActor } from "../projects/_lib/read-session";
import { pageMyProjects } from "./_lib/my-projects-page";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handler = createApiRoute(async ({ request }) => {
  const userId = await resolveRequestActor(request);
  if (userId === null) {
    // 由服务层给出 401 unauthenticated，路由层不复制入口层错误口径（02 §11）。
    await listMyProjects(null);
    return { status: 200, body: null };
  }
  const query = parseListQuery(request);
  const result = await listMyProjects(userId);
  const page = pageMyProjects(result, userId, query, { secret: getConfig().CURSOR_SECRET });
  return { status: 200, body: page };
});

export async function GET(request: Request): Promise<Response> {
  return handler(request);
}
