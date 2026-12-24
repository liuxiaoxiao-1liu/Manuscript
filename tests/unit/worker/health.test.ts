import { createServer, type Server, type Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { REQUEST_ID_HEADER } from "@server/http";
import { GET as getLive } from "../../../app/api/health/live/route";

function healthRequest(path: string, requestId?: string): Request {
  const headers: Record<string, string> = {};
  if (requestId !== undefined) {
    headers[REQUEST_ID_HEADER] = requestId;
  }
  return new Request(`http://localhost${path}`, { method: "GET", headers });
}

describe("GET /api/health/live（07 §5：只看进程）", () => {
  it("返回 200，响应键集固定为 status，带 X-Request-Id 与 no-store", async () => {
    const response = await getLive(healthRequest("/api/health/live", "rid-live-1"));
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(Object.keys(body)).toEqual(["status"]);
    expect(body["status"]).toBe("ok");
    expect(response.headers.get(REQUEST_ID_HEADER)).toBe("rid-live-1");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
  });
});

describe("GET /api/health/ready 超时降级（07 §5）", () => {
  let server: Server;
  let sockets: Set<Socket>;
  let getReady: (request: Request) => Promise<Response>;

  beforeAll(async () => {
    sockets = new Set();
    // 只接受 TCP 连接但不回 PostgreSQL 握手，制造稳定的数据库超时场景。
    server = createServer((socket) => {
      sockets.add(socket);
      socket.on("error", () => undefined);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("未能取得测试用端口");
    }

    process.env.DATABASE_URL = `postgres://manuscript:manuscript@127.0.0.1:${address.port}/manuscript`;
    process.env.SESSION_SECRET = "s".repeat(32);
    process.env.CURSOR_SECRET = "c".repeat(32);
    // 配置与服务层连接池在模块级缓存：重置模块注册表，确保使用本用例的假 DATABASE_URL。
    vi.resetModules();
    const route = await import("../../../app/api/health/ready/route");
    getReady = route.GET;
  }, 10_000);

  afterAll(async () => {
    for (const socket of sockets) {
      socket.destroy();
    }
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  it("数据库探测超过 1500ms 返回 503，响应体无内部细节", async () => {
    const startedAt = Date.now();
    const response = await getReady(healthRequest("/api/health/ready", "rid-ready-timeout"));
    const elapsedMs = Date.now() - startedAt;
    const text = await response.text();
    const body = JSON.parse(text) as Record<string, unknown>;

    expect(response.status).toBe(503);
    expect(elapsedMs).toBeGreaterThanOrEqual(1400);
    expect(Object.keys(body)).toEqual(["status"]);
    expect(body["status"]).toBe("unavailable");
    expect(response.headers.get(REQUEST_ID_HEADER)).toBe("rid-ready-timeout");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(text).not.toMatch(/stack|timed out|127\.0\.0\.1|postgres|select/i);
  }, 10_000);
});
