import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { ERROR_CODES } from "@server/http";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { POST as postLogin } from "../../../app/api/auth/login/route";
import { POST as postPassword } from "../../../app/api/auth/password/route";
import { POST as postRegister } from "../../../app/api/auth/register/route";
import { GET as getSession } from "../../../app/api/auth/session/route";
import {
  cleanupAuthPrefix,
  connectAuthDatabase,
  createAuthPrefix,
  emailFor,
} from "../auth/support";
import { probeDatabase, reportSkip } from "../support/database";
import {
  PASSWORD,
  cookieHeader,
  expectCommonHeaders,
  expectErrorEnvelope,
  getSessionRequest,
  installAuthRuntime,
  postJsonRequest,
  requireSetCookie,
  parseSetCookie,
  type SessionBody,
} from "./support";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const NEW_PASSWORD = "another long password";

suite("认证路由：修改密码（02 §14.2、02 §14.4、01 §8）", () => {
  const prefix = createAuthPrefix("routes-password");
  let handle: DatabaseHandle | undefined;
  let ipCounter = 0;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
  }

  function nextIp(label: string): string {
    ipCounter += 1;
    return `${prefix}-${label}-ip-${ipCounter}`;
  }

  beforeAll(async () => {
    handle = connectAuthDatabase(probe.available ? probe.url : "");
    await cleanupAuthPrefix(handle.db, prefix);
  }, 30_000);

  beforeEach(() => {
    installAuthRuntime(database().db);
  });

  afterAll(async () => {
    setAuthRuntime(null);
    if (handle !== undefined) {
      await cleanupAuthPrefix(handle.db, prefix);
      await handle.pool.end();
    }
  }, 30_000);

  interface PasswordScenario {
    readonly email: string;
    readonly primaryCookie: string;
    readonly primaryCsrf: string;
    readonly secondaryCookie: string;
  }

  async function seedUserWithTwoSessions(label: string): Promise<PasswordScenario> {
    const email = emailFor(prefix, label);
    const register = await postRegister(
      postJsonRequest(
        "/api/auth/register",
        { email, password: PASSWORD, display_name: "改密用户" },
        { "x-forwarded-for": nextIp("register") },
      ),
    );
    expect(register.status).toBe(200);
    const registerBody = (await register.json()) as SessionBody;
    const primaryCookie = cookieHeader(parseSetCookie(requireSetCookie(register)));

    const login = await postLogin(
      postJsonRequest(
        "/api/auth/login",
        { email, password: PASSWORD },
        { "x-forwarded-for": nextIp("login") },
      ),
    );
    expect(login.status).toBe(200);
    const secondaryCookie = cookieHeader(parseSetCookie(requireSetCookie(login)));
    return {
      email,
      primaryCookie,
      primaryCsrf: registerBody.csrf_token,
      secondaryCookie,
    };
  }

  function changePasswordRequest(input: {
    readonly cookie?: string;
    readonly csrfToken?: string;
    readonly body?: unknown;
    readonly requestId: string;
  }): Request {
    const headers: Record<string, string> = {
      "X-Request-Id": input.requestId,
      "Content-Type": "application/json",
    };
    if (input.cookie !== undefined) {
      headers["Cookie"] = input.cookie;
    }
    if (input.csrfToken !== undefined) {
      headers["X-CSRF-Token"] = input.csrfToken;
    }
    return new Request("http://localhost/api/auth/password", {
      method: "POST",
      headers,
      body: JSON.stringify(input.body ?? {}),
    });
  }

  it("未登录返回 401 unauthenticated；缺 CSRF 返回 403 forbidden", async () => {
    const anonymous = await postPassword(
      changePasswordRequest({
        requestId: "rid-password-anon",
        body: { current_password: PASSWORD, new_password: NEW_PASSWORD },
      }),
    );
    await expectErrorEnvelope(anonymous, 401, ERROR_CODES.unauthenticated, "rid-password-anon");

    const scenario = await seedUserWithTwoSessions("authz");
    const missingCsrf = await postPassword(
      changePasswordRequest({
        requestId: "rid-password-no-csrf",
        cookie: scenario.primaryCookie,
        body: { current_password: PASSWORD, new_password: NEW_PASSWORD },
      }),
    );
    await expectErrorEnvelope(missingCsrf, 403, ERROR_CODES.forbidden, "rid-password-no-csrf");

    const wrongCsrf = await postPassword(
      changePasswordRequest({
        requestId: "rid-password-bad-csrf",
        cookie: scenario.primaryCookie,
        csrfToken: "wrong-csrf-token",
        body: { current_password: PASSWORD, new_password: NEW_PASSWORD },
      }),
    );
    await expectErrorEnvelope(wrongCsrf, 403, ERROR_CODES.forbidden, "rid-password-bad-csrf");
  });

  it("新密码不合规返回 400 invalid_request；当前密码错误返回 401 invalid_credentials", async () => {
    const scenario = await seedUserWithTwoSessions("validation");

    const tooShort = await postPassword(
      changePasswordRequest({
        requestId: "rid-password-short",
        cookie: scenario.primaryCookie,
        csrfToken: scenario.primaryCsrf,
        body: { current_password: PASSWORD, new_password: "short" },
      }),
    );
    await expectErrorEnvelope(tooShort, 400, ERROR_CODES.invalid_request, "rid-password-short");

    const controlChar = await postPassword(
      changePasswordRequest({
        requestId: "rid-password-control",
        cookie: scenario.primaryCookie,
        csrfToken: scenario.primaryCsrf,
        body: { current_password: PASSWORD, new_password: "valid length\u0000password" },
      }),
    );
    await expectErrorEnvelope(
      controlChar,
      400,
      ERROR_CODES.invalid_request,
      "rid-password-control",
    );

    const wrongCurrent = await postPassword(
      changePasswordRequest({
        requestId: "rid-password-wrong-current",
        cookie: scenario.primaryCookie,
        csrfToken: scenario.primaryCsrf,
        body: { current_password: `${PASSWORD}-wrong`, new_password: NEW_PASSWORD },
      }),
    );
    await expectErrorEnvelope(
      wrongCurrent,
      401,
      ERROR_CODES.invalid_credentials,
      "rid-password-wrong-current",
    );
  });

  it("成功 204：旧密码失效、新密码可登录；其他会话失效、当前会话仍可用", async () => {
    const scenario = await seedUserWithTwoSessions("success");

    const response = await postPassword(
      changePasswordRequest({
        requestId: "rid-password-success",
        cookie: scenario.primaryCookie,
        csrfToken: scenario.primaryCsrf,
        body: { current_password: PASSWORD, new_password: NEW_PASSWORD },
      }),
    );
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expectCommonHeaders(response, "rid-password-success");
    expect(response.headers.get("set-cookie")).toBeNull();

    const oldLogin = await postLogin(
      postJsonRequest(
        "/api/auth/login",
        { email: scenario.email, password: PASSWORD },
        { "X-Request-Id": "rid-login-old-password", "x-forwarded-for": nextIp("old-login") },
      ),
    );
    await expectErrorEnvelope(
      oldLogin,
      401,
      ERROR_CODES.invalid_credentials,
      "rid-login-old-password",
    );

    const newLogin = await postLogin(
      postJsonRequest(
        "/api/auth/login",
        { email: scenario.email, password: NEW_PASSWORD },
        { "X-Request-Id": "rid-login-new-password", "x-forwarded-for": nextIp("new-login") },
      ),
    );
    expect(newLogin.status).toBe(200);
    expectCommonHeaders(newLogin, "rid-login-new-password");

    const currentSession = await getSession(
      getSessionRequest({
        Cookie: scenario.primaryCookie,
        "X-Request-Id": "rid-password-current-session",
      }),
    );
    expect(currentSession.status).toBe(200);
    expectCommonHeaders(currentSession, "rid-password-current-session");

    const otherSession = await getSession(
      getSessionRequest({
        Cookie: scenario.secondaryCookie,
        "X-Request-Id": "rid-password-other-session",
      }),
    );
    await expectErrorEnvelope(
      otherSession,
      401,
      ERROR_CODES.unauthenticated,
      "rid-password-other-session",
    );
  });
});
