import { describe, expect, it } from "vitest";

import { formatUtcDate, formatUtcDateTime } from "../../../../app/shared/format/date";

describe("UTC 日期格式化", () => {
  it("按 UTC 向下取整到日，不随本地时区偏移", () => {
    expect(formatUtcDate("2026-12-15T23:59:59.999Z")).toBe("2026-12-15");
    expect(formatUtcDate("2026-12-15T00:00:00.000Z")).toBe("2026-12-15");
    expect(formatUtcDate("2026-01-01T00:00:00+08:00")).toBe("2025-12-31");
  });

  it("日期时间用 UTC 时分", () => {
    expect(formatUtcDateTime("2026-12-15T02:07:30.000Z")).toBe("2026-12-15 02:07");
    expect(formatUtcDateTime("2026-12-15T23:59:00+08:00")).toBe("2026-12-15 15:59");
  });

  it("非法输入返回空串，不抛异常也不显示本地时间", () => {
    expect(formatUtcDate("not-a-date")).toBe("");
    expect(formatUtcDateTime("")).toBe("");
  });
});
