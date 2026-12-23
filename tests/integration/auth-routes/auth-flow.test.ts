import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { ERROR_CODES } from "@server/http";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { POST as postLogin } from "../../../app/api/auth/login/route";
import { POST as postLogout } from "../../../app/api/auth/logout/route";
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
  expectActiveSessionCookie,
  expectCommonHeaders,
  expectErrorEnvelope,
  expectExpiredSessionCookie,
  getSessionRequest,
  installAuthRuntime,
  logoutRequest,
  postJsonRequest,
  requireSetCookie,
  type SessionBody,
} from "./support";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

suite("认证路由：注册→登录→会话→登出（02 §14、01 §7）", () => {
  const prefix = createAuthPrefix("routes-flow");
  let handle: DatabaseHandle | undefined;

  function database(): DatabaseHandle {
    if (handle === undefined) {
      throw new Error("集成测试未连接数据库");
    }
    return handle;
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

  it("注册、登录、会话查询、登出全链路与 Cookie 属性", async () => {
    const email = emailFor(prefix, "flow");
    const localPart = email.slice(0, email.indexOf("@"));

    const registerResponse = await postRegister(
      postJsonRequest(
        "/api/auth/register",
        { email, password: PASSWORD, display_name: "客户端传入显示名" },
        { "X-Request-Id": "rid-register-flow", "x-forwarded-for": `${prefix}-ip-register` },
      ),
    );
    expect(registerResponse.status).toBe(200);
    expectCommonHeaders(registerResponse, "rid-register-flow");
    const registerBody = (await registerResponse.json()) as SessionBody;
    expect(Object.keys(registerBody).sort()).toEqual(["csrf_token", "display_name", "user_id"]);
    expect(registerBody.display_name).toBe(localPart);
    expect(registerBody.csrf_token).not.toBe("");
    const registerCookie = expectActiveSessionCookie(requireSetCookie(registerResponse), {
      secure: false,
    });
    expect(registerCookie.value).toMatch(SESSION_TOKEN_PATTERN);
    expect(JSON.stringify(registerBody)).not.toContain(registerCookie.value);

    const loginResponse = await postLogin(
      postJsonRequest(
        "/api/auth/login",
        { email, password: PASSWORD },
        { "X-Request-Id": "rid-login-flow", "x-forwarded-for": `${prefix}-ip-login` },
      ),
    );
    expect(loginResponse.status).toBe(200);
    expectCommonHeaders(loginResponse, "rid-login-flow");
    const loginBody = (await loginResponse.json()) as SessionBody;
    expect(Object.keys(loginBody).sort()).toEqual(["csrf_token", "display_name", "user_id"]);
    expect(loginBody.user_id).toBe(registerBody.user_id);
    expect(loginBody.display_name).toBe(localPart);
    expect(loginBody.csrf_token).not.toBe(registerBody.csrf_token);
    const loginCookie = expectActiveSessionCookie(requireSetCookie(loginResponse), {
      secure: false,
    });
    expect(loginCookie.value).not.toBe(registerCookie.value);
    expect(JSON.stringify(loginBody)).not.toContain(loginCookie.value);

    const sessionResponse = await getSession(
      getSessionRequest({
        Cookie: cookieHeader(loginCookie),
        "X-Request-Id": "rid-session-flow",
      }),
    );
    expect(sessionResponse.status).toBe(200);
    expectCommonHeaders(sessionResponse, "rid-session-flow");
    expect(sessionResponse.headers.get("set-cookie")).toBeNull();
    const sessionBody = (await sessionResponse.json()) as SessionBody;
    expect(Object.keys(sessionBody).sort()).toEqual(["csrf_token", "display_name", "user_id"]);
    expect(sessionBody.user_id).toBe(loginBody.user_id);
    expect(sessionBody.display_name).toBe(localPart);
    expect(sessionBody.csrf_token).not.toBe(loginBody.csrf_token);

    const logoutResponse = await postLogout(
      logoutRequest({
        Cookie: cookieHeader(loginCookie),
        "X-CSRF-Token": sessionBody.csrf_token,
        "X-Request-Id": "rid-logout-flow",
      }),
    );
    expect(logoutResponse.status).toBe(204);
    expect(await logoutResponse.text()).toBe("");
    expectCommonHeaders(logoutResponse, "rid-logout-flow");
    expectExpiredSessionCookie(requireSetCookie(logoutResponse), { secure: false });

    const afterLogout = await getSession(
      getSessionRequest({
        Cookie: cookieHeader(loginCookie),
        "X-Request-Id": "rid-after-logout",
      }),
    );
    await expectErrorEnvelope(afterLogout, 401, ERROR_CODES.unauthenticated, "rid-after-logout");
  });

  it("生产环境 Cookie 带 Secure，且不设置 Domain", async () => {
    installAuthRuntime(database().db, { secureCookies: true });
    const email = emailFor(prefix, "secure");
    const registerResponse = await postRegister(
      postJsonRequest(
        "/api/auth/register",
        { email, password: PASSWORD, display_name: "Secure 用户" },
        { "x-forwarded-for": `${prefix}-ip-secure` },
      ),
    );
    expect(registerResponse.status).toBe(200);
    const registerBody = (await registerResponse.json()) as SessionBody;
    const cookie = expectActiveSessionCookie(requireSetCookie(registerResponse), {
      secure: true,
    });

    const logoutResponse = await postLogout(
      logoutRequest({
        Cookie: cookieHeader(cookie),
        "X-CSRF-Token": registerBody.csrf_token,
      }),
    );
    expect(logoutResponse.status).toBe(204);
    expectExpiredSessionCookie(requireSetCookie(logoutResponse), { secure: true });
  });

  it("会话查询：无 Cookie 与伪造 Cookie 都返回 401，requestId 生成并与错误体一致", async () => {
    const missing = await getSession(getSessionRequest());
    const missingHeader = expectCommonHeaders(missing);
    expect(missingHeader).toMatch(UUID_V4);
    const missingPayload = await expectErrorEnvelope(
      missing,
      401,
      ERROR_CODES.unauthenticated,
      missingHeader,
    );
    expect(missingPayload.requestId).toBe(missingHeader);

    const forged = await getSession(
      getSessionRequest({
        Cookie: "ms_session=forged-session-token",
        "X-Request-Id": "rid-session-forged",
      }),
    );
    await expectErrorEnvelope(forged, 401, ERROR_CODES.unauthenticated, "rid-session-forged");
  });

  it("登出顺序：无会话 401 优先于 CSRF 403；有会话缺/错 CSRF 403 且不撤销会话", async () => {
    const email = emailFor(prefix, "logout-order");
    const registerResponse = await postRegister(
      postJsonRequest(
        "/api/auth/register",
        { email, password: PASSWORD, display_name: "登出顺序" },
        { "x-forwarded-for": `${prefix}-ip-logout-order` },
      ),
    );
    expect(registerResponse.status).toBe(200);
    const registerBody = (await registerResponse.json()) as SessionBody;
    const cookie = expectActiveSessionCookie(requireSetCookie(registerResponse), {
      secure: false,
    });
    const cookieText = cookieHeader(cookie);

    const noSession = await postLogout(
      logoutRequest({
        "X-CSRF-Token": "irrelevant-csrf-token",
        "X-Request-Id": "rid-logout-no-session",
      }),
    );
    await expectErrorEnvelope(noSession, 401, ERROR_CODES.unauthenticated, "rid-logout-no-session");

    const missingCsrf = await postLogout(
      logoutRequest({
        Cookie: cookieText,
        "X-Request-Id": "rid-logout-missing-csrf",
      }),
    );
    await expectErrorEnvelope(missingCsrf, 403, ERROR_CODES.forbidden, "rid-logout-missing-csrf");

    const wrongCsrf = await postLogout(
      logoutRequest({
        Cookie: cookieText,
        "X-CSRF-Token": "wrong-csrf-token-value",
        "X-Request-Id": "rid-logout-wrong-csrf",
      }),
    );
    await expectErrorEnvelope(wrongCsrf, 403, ERROR_CODES.forbidden, "rid-logout-wrong-csrf");

    const sessionResponse = await getSession(
      getSessionRequest({
        Cookie: cookieText,
        "X-Request-Id": "rid-session-still-valid",
      }),
    );
    expect(sessionResponse.status).toBe(200);
    const sessionBody = (await sessionResponse.json()) as SessionBody;

    const staleCsrf = await postLogout(
      logoutRequest({
        Cookie: cookieText,
        "X-CSRF-Token": registerBody.csrf_token,
        "X-Request-Id": "rid-logout-stale-csrf",
      }),
    );
    await expectErrorEnvelope(staleCsrf, 403, ERROR_CODES.forbidden, "rid-logout-stale-csrf");

    const logoutResponse = await postLogout(
      logoutRequest({
        Cookie: cookieText,
        "X-CSRF-Token": sessionBody.csrf_token,
        "X-Request-Id": "rid-logout-success",
      }),
    );
    expect(logoutResponse.status).toBe(204);
    expectExpiredSessionCookie(requireSetCookie(logoutResponse), { secure: false });

    const repeatLogout = await postLogout(
      logoutRequest({
        Cookie: cookieText,
        "X-CSRF-Token": sessionBody.csrf_token,
        "X-Request-Id": "rid-logout-repeat",
      }),
    );
    await expectErrorEnvelope(repeatLogout, 401, ERROR_CODES.unauthenticated, "rid-logout-repeat");
  });
});
