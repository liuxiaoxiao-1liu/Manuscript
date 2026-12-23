import { describe, expect, it } from "vitest";

import { createApiRoute, type ApiRouteContext } from "../../../app/api/_lib/route-handler";
import { ERROR_CODES, HttpBoundaryError, REQUEST_ID_HEADER } from "@server/http";
import type { Logger } from "@server/observability/logger";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

interface LogEntry {
  readonly message: string;
  readonly fields: Record<string, unknown> | undefined;
}

function silentLogger(entries?: LogEntry[]): Logger {
  const push = (message: string, fields?: Record<string, unknown>) => {
    entries?.push({ message, fields });
  };
  return { debug: push, info: push, warn: push, error: push };
}

function requestWith(requestId?: string): Request {
  if (requestId === undefined) {
    return new Request("http://localhost/api/auth/session", { method: "GET" });
  }
  return new Request("http://localhost/api/auth/session", {
    method: "GET",
    headers: { [REQUEST_ID_HEADER]: requestId },
  });
}

describe("route 包装：requestId 与响应头", () => {
  it("透传合法 X-Request-Id，成功与错误响应都带同一个头", async () => {
    const seen: ApiRouteContext[] = [];
    const success = createApiRoute((context) => {
      seen.push(context);
      return {
        status: 200,
        body: { ok: true },
        headers: { "Set-Cookie": "ms_session=token; Path=/; HttpOnly" },
      };
    });
    const failure = createApiRoute(() => {
      throw new HttpBoundaryError(ERROR_CODES.forbidden);
    });

    const okResponse = await success(requestWith("trace-route-1"));
    const failResponse = await failure(requestWith("trace-route-1"));

    expect(seen.map((context) => context.requestId)).toEqual(["trace-route-1"]);
    expect(okResponse.status).toBe(200);
    expect(okResponse.headers.get(REQUEST_ID_HEADER)).toBe("trace-route-1");
    expect(okResponse.headers.get("Cache-Control")).toContain("no-store");
    expect(okResponse.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(okResponse.headers.get("Set-Cookie")).toBe("ms_session=token; Path=/; HttpOnly");
    expect(await okResponse.json()).toEqual({ ok: true });

    expect(failResponse.status).toBe(403);
    expect(failResponse.headers.get(REQUEST_ID_HEADER)).toBe("trace-route-1");
    expect(failResponse.headers.get("Cache-Control")).toContain("no-store");
  });

  it("缺失或非法 X-Request-Id 时生成 UUID，且响应头与上下文一致", async () => {
    const seen: string[] = [];
    const route = createApiRoute((context) => {
      seen.push(context.requestId);
      return { status: 204 };
    });

    const missing = await route(requestWith());
    const illegal = await route(requestWith("has space"));
    const tooLong = await route(requestWith("x".repeat(129)));

    const missingId = missing.headers.get(REQUEST_ID_HEADER);
    const illegalId = illegal.headers.get(REQUEST_ID_HEADER);
    const tooLongId = tooLong.headers.get(REQUEST_ID_HEADER);

    expect(missingId).toMatch(UUID_V4);
    expect(illegalId).toMatch(UUID_V4);
    expect(tooLongId).toMatch(UUID_V4);
    expect(seen).toEqual([missingId, illegalId, tooLongId]);
  });

  it("ApiRouteResult 可显式覆盖 Cache-Control，未声明时仍为 private, no-store", async () => {
    const override = createApiRoute(() => ({
      status: 200,
      body: { ok: true },
      cacheControl: "public, max-age=0, must-revalidate",
    }));
    const defaulted = createApiRoute(() => ({ status: 200, body: { ok: true } }));

    const overridden = await override(requestWith("trace-cache-override"));
    const normal = await defaulted(requestWith("trace-cache-default"));

    expect(overridden.headers.get("Cache-Control")).toBe("public, max-age=0, must-revalidate");
    expect(normal.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("204 响应无正文、无 Content-Type，仍带 requestId 与 Cache-Control", async () => {
    const route = createApiRoute(() => ({ status: 204 }));
    const response = await route(requestWith("trace-204"));

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(response.headers.get(REQUEST_ID_HEADER)).toBe("trace-204");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("Content-Type")).toBeNull();
  });
});

describe("route 包装：错误信封", () => {
  const AUTH_CODES = [
    [ERROR_CODES.invalid_request, 400],
    [ERROR_CODES.unauthenticated, 401],
    [ERROR_CODES.invalid_credentials, 401],
    [ERROR_CODES.rate_limited, 429],
  ] as const;

  it.each(AUTH_CODES)(
    "%s 映射到 HTTP %i，键集恰好是 code/message/requestId",
    async (code, status) => {
      const route = createApiRoute(() => {
        throw new HttpBoundaryError(code);
      });
      const response = await route(requestWith("trace-envelope"));
      const body = (await response.json()) as { error: Record<string, unknown> };

      expect(response.status).toBe(status);
      expect(response.headers.get(REQUEST_ID_HEADER)).toBe("trace-envelope");
      expect(Object.keys(body)).toEqual(["error"]);
      expect(Object.keys(body.error)).toEqual(["code", "message", "requestId"]);
      expect(body.error["code"]).toBe(code);
      expect(body.error["requestId"]).toBe("trace-envelope");
      expect(typeof body.error["message"]).toBe("string");
      expect(body.error["message"]).not.toBe("");
    },
  );

  it("未知异常统一 500：不伪造业务码、不泄漏堆栈，内部原因只进日志", async () => {
    const entries: LogEntry[] = [];
    const route = createApiRoute(
      () => {
        throw new Error("secret-db-detail: select * from users");
      },
      { logger: silentLogger(entries) },
    );

    const response = await route(requestWith("trace-500"));
    const text = await response.text();
    const body = JSON.parse(text) as { error: Record<string, unknown> };

    expect(response.status).toBe(500);
    expect(response.headers.get(REQUEST_ID_HEADER)).toBe("trace-500");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(body.error["requestId"]).toBe("trace-500");
    expect(body.error["message"]).toBe("internal server error");
    expect(Object.keys(body.error).sort()).toEqual(["message", "requestId"]);
    expect(Object.keys(body.error)).not.toContain("code");
    expect(text).not.toMatch(/stack|secret-db-detail|select \*|node_modules|\.ts:/i);

    expect(entries).toHaveLength(1);
    expect(entries[0]?.message).toBe("http.unhandled_error");
    expect(entries[0]?.fields?.["requestId"]).toBe("trace-500");
  });
});
