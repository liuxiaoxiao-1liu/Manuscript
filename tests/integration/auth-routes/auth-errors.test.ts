import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { DatabaseHandle } from "@db/client";
import { ERROR_CODES } from "@server/http";

import { setAuthRuntime } from "../../../app/api/_lib/auth-runtime";
import { POST as postLogin } from "../../../app/api/auth/login/route";
import { POST as postRegister } from "../../../app/api/auth/register/route";
import {
  cleanupAuthPrefix,
  connectAuthDatabase,
  createAuthPrefix,
  emailFor,
} from "../auth/support";
import { probeDatabase, reportSkip } from "../support/database";
import {
  PASSWORD,
  expectErrorEnvelope,
  installAuthRuntime,
  postJsonRequest,
  postRawRequest,
  type SessionBody,
} from "./support";

const probe = await probeDatabase(process.env.DATABASE_URL);
reportSkip(probe);
const suite = probe.available ? describe : describe.skip;

suite("认证路由：错误码、校验与限流（01 §8、02 §14）", () => {
  const prefix = createAuthPrefix("routes-errors");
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

  it("重复邮箱（含大小写与空白变体）返回 400 invalid_request", async () => {
    const email = emailFor(prefix, "duplicate");
    const first = await postRegister(
      postJsonRequest(
        "/api/auth/register",
        { email, password: PASSWORD, display_name: "首个账号" },
        { "x-forwarded-for": nextIp("dup") },
      ),
    );
    expect(first.status).toBe(200);

    const duplicate = await postRegister(
      postJsonRequest(
        "/api/auth/register",
        {
          email: `  ${email.toUpperCase()}  `,
          password: "another valid long password",
          display_name: "重复账号",
        },
        { "X-Request-Id": "rid-register-duplicate", "x-forwarded-for": nextIp("dup") },
      ),
    );
    await expectErrorEnvelope(
      duplicate,
      400,
      ERROR_CODES.invalid_request,
      "rid-register-duplicate",
    );
  });

  it("严格对象与请求体校验失败一律 400 invalid_request", async () => {
    const email = emailFor(prefix, "invalid-body");
    const cases: Array<{
      readonly request: Request;
      readonly run: (request: Request) => Promise<Response>;
    }> = [
      {
        request: postJsonRequest(
          "/api/auth/register",
          { email, password: PASSWORD },
          { "X-Request-Id": "rid-missing-display-name", "x-forwarded-for": nextIp("invalid") },
        ),
        run: postRegister,
      },
      {
        request: postJsonRequest(
          "/api/auth/register",
          { email, password: PASSWORD, display_name: "合法", role: "OWNER" },
          { "X-Request-Id": "rid-unknown-field", "x-forwarded-for": nextIp("invalid") },
        ),
        run: postRegister,
      },
      {
        request: postRawRequest("/api/auth/login", "{not-json", {
          "Content-Type": "application/json",
          "X-Request-Id": "rid-invalid-json",
          "x-forwarded-for": nextIp("invalid"),
        }),
        run: postLogin,
      },
      {
        request: postRawRequest("/api/auth/login", JSON.stringify({ email, password: PASSWORD }), {
          "Content-Type": "text/plain",
          "X-Request-Id": "rid-wrong-content-type",
          "x-forwarded-for": nextIp("invalid"),
        }),
        run: postLogin,
      },
      {
        request: postRawRequest(
          "/api/auth/register",
          JSON.stringify({
            email: `${"a".repeat(70 * 1024)}@example.test`,
            password: PASSWORD,
            display_name: "超大请求",
          }),
          {
            "Content-Type": "application/json",
            "X-Request-Id": "rid-oversize-body",
            "x-forwarded-for": nextIp("invalid"),
          },
        ),
        run: postRegister,
      },
    ];

    for (const item of cases) {
      const response = await item.run(item.request);
      const requestId = item.request.headers.get("x-request-id") ?? undefined;
      await expectErrorEnvelope(response, 400, ERROR_CODES.invalid_request, requestId);
    }
  });

  it("登录失败统一 401 invalid_credentials，未知邮箱与错误密码同形", async () => {
    const email = emailFor(prefix, "creds");
    const registerResponse = await postRegister(
      postJsonRequest(
        "/api/auth/register",
        { email, password: PASSWORD, display_name: "凭据测试" },
        { "x-forwarded-for": nextIp("creds-register") },
      ),
    );
    expect(registerResponse.status).toBe(200);

    const wrongPassword = await postLogin(
      postJsonRequest(
        "/api/auth/login",
        { email, password: "wrong password value" },
        { "X-Request-Id": "rid-cred-neutral", "x-forwarded-for": nextIp("creds-login") },
      ),
    );
    const wrongPayload = await expectErrorEnvelope(
      wrongPassword,
      401,
      ERROR_CODES.invalid_credentials,
      "rid-cred-neutral",
    );

    const unknownEmail = await postLogin(
      postJsonRequest(
        "/api/auth/login",
        { email: emailFor(prefix, "absent"), password: "wrong password value" },
        { "X-Request-Id": "rid-cred-neutral", "x-forwarded-for": nextIp("creds-login") },
      ),
    );
    const unknownPayload = await expectErrorEnvelope(
      unknownEmail,
      401,
      ERROR_CODES.invalid_credentials,
      "rid-cred-neutral",
    );

    expect(wrongPayload).toEqual(unknownPayload);
    expect(wrongPayload.message).not.toContain(email);
    expect(wrongPayload.message).not.toContain("wrong password");
  });

  it("注册与登录触发限流返回 429 rate_limited，不泄漏剩余次数或账号信息", async () => {
    installAuthRuntime(database().db, { registerIpAttempts: 2, loginEmailFailures: 2 });

    const registerIp = `${prefix}-rate-register-ip`;
    const firstEmail = emailFor(prefix, "rate-a");
    const secondEmail = emailFor(prefix, "rate-b");
    for (const email of [firstEmail, secondEmail]) {
      const response = await postRegister(
        postJsonRequest(
          "/api/auth/register",
          { email, password: PASSWORD, display_name: "限流测试" },
          { "x-forwarded-for": registerIp },
        ),
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as SessionBody;
      expect(body.user_id).not.toBe("");
    }

    const limitedRegister = await postRegister(
      postJsonRequest(
        "/api/auth/register",
        { email: emailFor(prefix, "rate-c"), password: PASSWORD, display_name: "限流测试" },
        { "X-Request-Id": "rid-rate-register", "x-forwarded-for": registerIp },
      ),
    );
    const registerPayload = await expectErrorEnvelope(
      limitedRegister,
      429,
      ERROR_CODES.rate_limited,
      "rid-rate-register",
    );
    expect(Object.keys(registerPayload).sort()).toEqual(["code", "message", "requestId"]);

    const loginIp = `${prefix}-rate-login-ip`;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const failed = await postLogin(
        postJsonRequest(
          "/api/auth/login",
          { email: firstEmail, password: "wrong password value" },
          { "x-forwarded-for": loginIp },
        ),
      );
      await expectErrorEnvelope(failed, 401, ERROR_CODES.invalid_credentials);
    }

    const limitedLogin = await postLogin(
      postJsonRequest(
        "/api/auth/login",
        { email: firstEmail, password: PASSWORD },
        { "X-Request-Id": "rid-rate-login", "x-forwarded-for": loginIp },
      ),
    );
    const loginPayload = await expectErrorEnvelope(
      limitedLogin,
      429,
      ERROR_CODES.rate_limited,
      "rid-rate-login",
    );
    expect(Object.keys(loginPayload).sort()).toEqual(["code", "message", "requestId"]);
    expect(JSON.stringify(loginPayload)).not.toContain(firstEmail);
  });
});
