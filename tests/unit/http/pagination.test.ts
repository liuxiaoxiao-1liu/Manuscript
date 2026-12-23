import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  HttpBoundaryError,
  PAGE_SIZE_MAX,
  PAGE_SIZE_MIN,
  createCursorCodec,
  createListEnvelope,
  errorHttpStatus,
  isHttpBoundaryError,
  parsePageSize,
} from "@server/http";

const SECRET = "http-boundary-cursor-secret-0123456789";
const OTHER_SECRET = "another-http-boundary-secret-9876543210";

function expectInvalidCursor(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    expect(isHttpBoundaryError(error)).toBe(true);
    const boundary = error as HttpBoundaryError;
    expect(boundary.code).toBe("invalid_cursor");
    expect(errorHttpStatus(boundary.code)).toBe(400);
    return;
  }
  throw new Error("期望抛出 invalid_cursor，但没有抛出");
}

function expectPageSizeExceeded(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    expect(isHttpBoundaryError(error)).toBe(true);
    const boundary = error as HttpBoundaryError;
    expect(boundary.code).toBe("page_size_exceeded");
    expect(errorHttpStatus(boundary.code)).toBe(400);
    return;
  }
  throw new Error("期望抛出 page_size_exceeded，但没有抛出");
}

function expectInvalidRequest(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    expect(isHttpBoundaryError(error)).toBe(true);
    const boundary = error as HttpBoundaryError;
    expect(boundary.code).toBe("invalid_request");
    expect(errorHttpStatus(boundary.code)).toBe(400);
    return;
  }
  throw new Error("期望抛出 invalid_request，但没有抛出");
}

/** 以攻击者视角直接按约定算法造串，不依赖被测的 encode。 */
function signRaw(secret: string, json: string): string {
  const body = Buffer.from(json, "utf8");
  return `${body.toString("base64url")}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}

describe("页大小", () => {
  it("上下界与默认值", () => {
    expect(PAGE_SIZE_MIN).toBe(1);
    expect(PAGE_SIZE_MAX).toBe(100);
    expect(parsePageSize("1", 20)).toBe(1);
    expect(parsePageSize("100", 20)).toBe(100);
    expect(parsePageSize(undefined, 20)).toBe(20);
    expect(parsePageSize(null, 20)).toBe(20);
    expect(parsePageSize("", 20)).toBe(20);
    expect(parsePageSize(" 30 ", 20)).toBe(30);
  });

  it("101 拒绝为 page_size_exceeded", () => {
    expectPageSizeExceeded(() => parsePageSize("101", 20));
    expectPageSizeExceeded(() => parsePageSize("1000", 20));
  });

  it("0、负数、非整数、非数字归 invalid_request", () => {
    expectInvalidRequest(() => parsePageSize("0", 20));
    expectInvalidRequest(() => parsePageSize("-5", 20));
    expectInvalidRequest(() => parsePageSize("1.5", 20));
    expectInvalidRequest(() => parsePageSize("1e2", 20));
    expectInvalidRequest(() => parsePageSize("abc", 20));
    expectInvalidRequest(() => parsePageSize("+30", 20));
  });

  it("默认值越界属编程错误", () => {
    expect(() => parsePageSize(undefined, 0)).toThrow(RangeError);
    expect(() => parsePageSize(undefined, 101)).toThrow(RangeError);
    expect(() => parsePageSize(undefined, 1.5)).toThrow(RangeError);
  });
});

describe("复合游标编解码", () => {
  it("数字排序键往返一致", () => {
    const codec = createCursorCodec(SECRET);
    const payload = { sortKey: 1735689600000, id: "mr_01HZX" };
    expect(codec.decode(codec.encode(payload))).toEqual(payload);
  });

  it("字符串排序键与含特殊字符的 id 往返一致", () => {
    const codec = createCursorCodec(SECRET);
    const payload = { sortKey: "2026-12-15T00:00:00Z", id: "项目-段落/§1" };
    expect(codec.decode(codec.encode(payload))).toEqual(payload);
  });

  it("同一载荷编码稳定，且游标串里不出现明文 id", () => {
    const codec = createCursorCodec(SECRET);
    const payload = { sortKey: "2026-12-15", id: "user_secret_42" };
    const first = codec.encode(payload);
    expect(codec.encode(payload)).toBe(first);
    expect(first).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(first).not.toContain("user_secret_42");
  });

  it("密钥过短拒绝构造", () => {
    expect(() => createCursorCodec("short")).toThrow(RangeError);
    expect(() => createCursorCodec("")).toThrow(RangeError);
  });

  it("载荷非法属编程错误", () => {
    const codec = createCursorCodec(SECRET);
    expect(() => codec.encode({ sortKey: Number.NaN, id: "x" })).toThrow(TypeError);
    expect(() => codec.encode({ sortKey: Number.POSITIVE_INFINITY, id: "x" })).toThrow(TypeError);
    expect(() => codec.encode({ sortKey: "", id: "x" })).toThrow(TypeError);
    expect(() => codec.encode({ sortKey: 1, id: "" })).toThrow(TypeError);
  });
});

describe("游标拒绝路径", () => {
  const codec = createCursorCodec(SECRET);
  const valid = codec.encode({ sortKey: 100, id: "mr_1" });
  const [body, signature] = valid.split(".") as [string, string];

  it("篡改载荷段", () => {
    const flipped = `${body.slice(0, -1)}${body.endsWith("A") ? "B" : "A"}.${signature}`;
    expectInvalidCursor(() => codec.decode(flipped));
  });

  it("篡改签名字段", () => {
    const flipped = `${body}.${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`;
    expectInvalidCursor(() => codec.decode(flipped));
  });

  it("换密钥后无法通过校验", () => {
    const other = createCursorCodec(OTHER_SECRET);
    expectInvalidCursor(() => other.decode(valid));
  });

  it("截断", () => {
    expectInvalidCursor(() => codec.decode(valid.slice(0, -4)));
    expectInvalidCursor(() => codec.decode(""));
    expectInvalidCursor(() => codec.decode("x".repeat(600)));
  });

  it("非法 base64url 与非规范串", () => {
    expectInvalidCursor(() => codec.decode("not-a-cursor"));
    expectInvalidCursor(() => codec.decode("@@@.###"));
    expectInvalidCursor(() => codec.decode("a.b"));
    expectInvalidCursor(() => codec.decode(`${body}=.${signature}`));
    expectInvalidCursor(() => codec.decode(`${body}.${signature}.extra`));
  });

  it("签名合法但载荷结构不符", () => {
    expectInvalidCursor(() => codec.decode(signRaw(SECRET, "[]")));
    expectInvalidCursor(() => codec.decode(signRaw(SECRET, "null")));
    expectInvalidCursor(() => codec.decode(signRaw(SECRET, '"text"')));
    expectInvalidCursor(() => codec.decode(signRaw(SECRET, '{"k":1}')));
    expectInvalidCursor(() => codec.decode(signRaw(SECRET, '{"k":1,"i":"x","z":0}')));
    expectInvalidCursor(() => codec.decode(signRaw(SECRET, '{"k":null,"i":"x"}')));
    expectInvalidCursor(() => codec.decode(signRaw(SECRET, '{"k":1,"i":""}')));
    expectInvalidCursor(() => codec.decode(signRaw(SECRET, "not json")));
  });
});

describe("列表信封", () => {
  it("键集与顺序精确", () => {
    const envelope = createListEnvelope({
      items: [{ id: "a" }, { id: "b" }],
      total: 5,
      nextCursor: "cursor-2",
      snapshotToken: "snap-1",
    });
    expect(Object.keys(envelope)).toEqual(["items", "total", "next_cursor", "snapshot_token"]);
    expect(envelope.total).toBe(5);
    expect(envelope.next_cursor).toBe("cursor-2");
    expect(envelope.snapshot_token).toBe("snap-1");
    expect(envelope.items).toHaveLength(2);
  });

  it("缺省游标为 null，不省略键", () => {
    const envelope = createListEnvelope({ items: [], total: 0, snapshotToken: "snap-0" });
    expect(Object.keys(envelope)).toEqual(["items", "total", "next_cursor", "snapshot_token"]);
    expect(envelope.next_cursor).toBeNull();
  });

  it("total 小于本页条目数直接抛错，防止先分页再过滤", () => {
    expect(() =>
      createListEnvelope({ items: [{ id: "a" }, { id: "b" }], total: 1, snapshotToken: "s" }),
    ).toThrow(TypeError);
  });

  it("total 非非负整数、快照缺失、游标为空串均拒绝", () => {
    expect(() => createListEnvelope({ items: [], total: -1, snapshotToken: "s" })).toThrow(
      TypeError,
    );
    expect(() => createListEnvelope({ items: [], total: 1.5, snapshotToken: "s" })).toThrow(
      TypeError,
    );
    expect(() => createListEnvelope({ items: [], total: 0, snapshotToken: "" })).toThrow(TypeError);
    expect(() =>
      createListEnvelope({ items: [], total: 0, nextCursor: "", snapshotToken: "s" }),
    ).toThrow(TypeError);
  });

  it("items 是副本，调用方后续改动不影响信封", () => {
    const items = [{ id: "a" }];
    const envelope = createListEnvelope({ items, total: 1, snapshotToken: "s" });
    items.push({ id: "b" });
    expect(envelope.items).toHaveLength(1);
  });
});
