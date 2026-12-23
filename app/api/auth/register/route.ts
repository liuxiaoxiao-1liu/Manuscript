import { handleRegister } from "../../_lib/auth-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return handleRegister(request);
}
