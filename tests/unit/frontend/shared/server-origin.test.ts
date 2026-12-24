import { describe, expect, it } from "vitest";

import { resolveServerBaseUrl } from "../../../../app/features/http/read";

describe("服务端渲染自请求的同源地址解析（03-frontend §1）", () => {
  it("回环主机走明文 http", () => {
    expect(resolveServerBaseUrl("localhost:3000")).toBe("http://localhost:3000");
    expect(resolveServerBaseUrl("127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
  });

  it("公网主机一律走 https，避免 308 重定向剥离 Cookie", () => {
    expect(resolveServerBaseUrl("37rkb3gaop7rzfmnc1r.traesite.cn")).toBe(
      "https://37rkb3gaop7rzfmnc1r.traesite.cn",
    );
    expect(resolveServerBaseUrl("manuscript.example.com:8443")).toBe(
      "https://manuscript.example.com:8443",
    );
  });

  it("缺失或非法 Host 回落本机默认地址", () => {
    expect(resolveServerBaseUrl(null)).toBe("http://localhost:3000");
    expect(resolveServerBaseUrl("")).toBe("http://localhost:3000");
    expect(resolveServerBaseUrl("evil.com/path")).toBe("http://localhost:3000");
    expect(resolveServerBaseUrl("evil.com@attacker.example")).toBe("http://localhost:3000");
    expect(resolveServerBaseUrl("host.example\r\nX-Injected: 1")).toBe("http://localhost:3000");
  });
});
