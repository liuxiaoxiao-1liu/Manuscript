/**
 * 只读路由的会话解析（02 §14.3：Cookie → token_hash 查会话 → 未过期且未撤销）。
 *
 * 无会话、会话过期或已撤销都按「无身份」处理，不在这里抛 401：
 * 项目内资源由服务层裁决 404，跨项目视图由服务层裁决 401（01 §8 边界）。
 */
import { validateSession, type AuthOutcome, type SessionIdentity } from "@server/auth";

import { getAuthRuntime } from "../../_lib/auth-runtime";
import { readSessionToken } from "../../_lib/session-cookie";

export type SessionValidator = (token: string) => Promise<AuthOutcome<SessionIdentity>>;

export async function resolveActorId(
  request: Request,
  validate: SessionValidator,
): Promise<string | null> {
  const token = readSessionToken(request);
  if (token === null) {
    return null;
  }
  const outcome = await validate(token);
  return outcome.ok ? outcome.value.userId : null;
}

export async function resolveRequestActor(request: Request): Promise<string | null> {
  if (readSessionToken(request) === null) {
    return null;
  }
  const runtime = getAuthRuntime();
  return resolveActorId(request, (token) => validateSession(runtime.context, { token }));
}
