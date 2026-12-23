import { describe, expect, it } from "vitest";

import { resolveActorId } from "../../../app/api/projects/_lib/read-session";
import {
  UNAUTHENTICATED,
  authFailure,
  authSuccess,
  SESSION_COOKIE_NAME,
  type AuthOutcome,
  type SessionIdentity,
} from "@server/auth";

const EXPIRES_AT = new Date("2027-01-01T00:00:00.000Z");

function getRequest(cookie?: string): Request {
  const headers: Record<string, string> = {};
  if (cookie !== undefined) {
    headers["Cookie"] = cookie;
  }
  return new Request("http://localhost/api/my-projects", { method: "GET", headers });
}

describe("只读路由的未登录 / 已登录分支（02 §14.3、01 §8）", () => {
  it("无 Cookie 时返回 null，且不触发会话校验（不查库）", async () => {
    let calls = 0;
    const actor = await resolveActorId(getRequest(), async () => {
      calls += 1;
      return authFailure<SessionIdentity>(UNAUTHENTICATED);
    });
    expect(actor).toBeNull();
    expect(calls).toBe(0);
  });

  it("Cookie 校验成功时返回会话对应的 userId", async () => {
    const seen: string[] = [];
    const actor = await resolveActorId(
      getRequest(`${SESSION_COOKIE_NAME}=session-token-value`),
      async (token): Promise<AuthOutcome<SessionIdentity>> => {
        seen.push(token);
        return authSuccess({
          sessionId: "session-1",
          userId: "user-1",
          expiresAt: EXPIRES_AT,
        });
      },
    );

    expect(actor).toBe("user-1");
    expect(seen).toEqual(["session-token-value"]);
  });

  it("会话过期、撤销或伪造时返回 null，不向上抛 401（由服务层按入口边界决定）", async () => {
    for (const code of [UNAUTHENTICATED]) {
      const actor = await resolveActorId(
        getRequest(`${SESSION_COOKIE_NAME}=stale-token`),
        async () => authFailure<SessionIdentity>(code),
      );
      expect(actor).toBeNull();
    }
  });

  it("忽略空 Cookie 值，不把它当成会话令牌", async () => {
    let calls = 0;
    const actor = await resolveActorId(getRequest(`${SESSION_COOKIE_NAME}=`), async () => {
      calls += 1;
      return authFailure<SessionIdentity>(UNAUTHENTICATED);
    });
    expect(actor).toBeNull();
    expect(calls).toBe(0);
  });
});
