import { ERROR_CODE, ERROR_HTTP, type ErrorCode } from "@contracts/enums";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { backticked, firstToken, parseTableRows, readDoc, sliceSection } from "./support/docs";

// 期望值按 01-common.md §7（错误信封的 status 边界）、§8（认证与会话错误码表）、
// 05-qa.md §3.1（A1–A6）、§5.4（认证负向用例）、§9（准出门禁计数）硬编码。

const EXPECTED_AUTH_CODES: Array<[ErrorCode, number]> = [
  ["invalid_request", 400],
  ["unauthenticated", 401],
  ["invalid_credentials", 401],
  ["rate_limited", 429],
];

const EXPECTED_ERROR_CODE_COUNT = 20;
const BASELINE_ERROR_CODE_COUNT = 16;
const EXPECTED_AUTH_ASSERTION_IDS: readonly string[] = ["A1", "A2", "A3", "A4", "A5", "A6"];
const MIN_AUTH_NEGATIVE_CASES = 11;
const STATUS_FREE_HTTP_STATUSES: readonly number[] = [401, 429];

const EXPECTED_STATUS_FREE_CODES: readonly string[] = [
  "invalid_credentials",
  "rate_limited",
  "unauthenticated",
];

const qaDoc = readDoc("05-qa.md");
const commonDoc = readDoc("01-common.md");
const backendDoc = readDoc("02-backend.md");

const authAssertionRows = parseTableRows(
  sliceSection(qaDoc, "### 3.1 认证与会话断言", "### 3.2 内容契约断言"),
);
const authNegativeBlock = sliceSection(qaDoc, "### 5.4 认证与会话", "## 6.");
const authNegativeRows = parseTableRows(authNegativeBlock);
const gateBlock = sliceSection(qaDoc, "## 9. 准出门禁");
const envelopeBlock = sliceSection(commonDoc, "## 7. 字段与命名约定", "## 8.");
const authErrorRows = parseTableRows(
  sliceSection(commonDoc, "**认证与会话**", "**404 与 403 的边界**"),
);
const rateLimitBlock = sliceSection(backendDoc, "### 14.5 限流");

const sortedCodes = (): string[] => [...ERROR_CODE].sort();

interface ExpectedCode {
  http: number;
  code: string;
}

const expectedCodeOf = (cell: string | undefined): ExpectedCode => {
  const text = cell ?? "";
  const http = /\b([45]\d{2})\b/.exec(text);
  const code = backticked(text)[0];
  if (http === null || http[1] === undefined || code === undefined) {
    throw new Error(`无法解析期望码单元格：${text}`);
  }
  return { http: Number(http[1]), code };
};

const envelopeRow = (): string => {
  const line = envelopeBlock.split("\n").find((candidate) => candidate.includes("错误信封"));
  if (line === undefined) {
    throw new Error("01-common.md §7 找不到错误信封约定行");
  }
  return line;
};

const contractsErrorCodes = (): Array<{ code: string; http: number }> => {
  const raw = readFileSync(
    fileURLToPath(new URL("../../contracts/enums.json", import.meta.url)),
    "utf8",
  );
  const parsed = JSON.parse(raw) as { error_codes?: Array<{ code: string; http: number }> };
  return parsed.error_codes ?? [];
};

describe("认证错误码", () => {
  it("错误码总数由 16 增至 20", () => {
    expect(ERROR_CODE, `ERROR_CODE 数量应为 ${EXPECTED_ERROR_CODE_COUNT}`).toHaveLength(
      EXPECTED_ERROR_CODE_COUNT,
    );
    expect(
      EXPECTED_ERROR_CODE_COUNT - BASELINE_ERROR_CODE_COUNT,
      "本次认证契约新增的错误码数量应为 4",
    ).toBe(EXPECTED_AUTH_CODES.length);
  });

  it("4 个认证错误码全部存在", () => {
    for (const [code] of EXPECTED_AUTH_CODES) {
      expect(ERROR_CODE, `ERROR_CODE 缺少认证业务码 ${code}（01-common.md §8）`).toContain(code);
    }
  });

  it.each(EXPECTED_AUTH_CODES)("业务码 %s 的 HTTP 状态码应为 %i", (code, http) => {
    expect(ERROR_HTTP[code], `业务码 ${code} 的 HTTP 状态码与 01-common.md §8 不一致`).toBe(http);
  });

  it("新增的错误码恰为这 4 个，没有夹带其它改动", () => {
    const baseline = sortedCodes().filter(
      (code) => !EXPECTED_AUTH_CODES.some(([authCode]) => authCode === code),
    );
    expect(baseline, "除 4 个认证错误码之外，原有错误码集合必须保持不变").toHaveLength(
      BASELINE_ERROR_CODE_COUNT,
    );
    expect(
      [...EXPECTED_AUTH_CODES].map(([code]) => code).sort(),
      "认证错误码清单与 01-common.md §8 认证表不一致",
    ).toEqual(["invalid_credentials", "invalid_request", "rate_limited", "unauthenticated"]);
  });
});

describe("01-common.md §8 认证与会话错误码表", () => {
  it("表内每个错误码都在 ERROR_CODE 中且 HTTP 映射一致", () => {
    expect(authErrorRows.length, "认证与会话错误码表至少应有 6 行").toBeGreaterThanOrEqual(6);
    for (const cells of authErrorRows) {
      const scenario = cells[0] ?? "";
      const http = Number((cells[1] ?? "").trim());
      const code = backticked(cells[2] ?? "")[0];
      expect(code, `§8 认证表「${scenario}」缺少业务码`).toBeDefined();
      expect(Number.isInteger(http), `§8 认证表「${scenario}」的 HTTP 列不是状态码`).toBe(true);
      expect(ERROR_CODE, `§8 认证表「${scenario}」引用了未定义业务码 ${code}`).toContain(code);
      expect(ERROR_HTTP[code as ErrorCode], `§8 认证表「${scenario}」的 HTTP 与契约不一致`).toBe(
        http,
      );
    }
  });

  it("认证表覆盖 4 个新增业务码", () => {
    const documented = authErrorRows.flatMap((cells) => backticked(cells[2] ?? ""));
    for (const [code] of EXPECTED_AUTH_CODES) {
      expect(documented, `01-common.md §8 认证表缺少业务码 ${code}`).toContain(code);
    }
  });
});

describe("error.status 的携带边界", () => {
  it("01-common.md §7 只允许 invalid_transition 携带 error.status", () => {
    const row = envelopeRow();
    expect(row, "错误信封必须声明 error.status 字段").toContain("error.status");
    expect(row, "01-common.md §7 应只允许 invalid_transition 携带 error.status").toContain(
      "仅 `invalid_transition`",
    );
  });

  it("01-common.md §7 显式声明 401 与 429 不携带 status", () => {
    expect(envelopeRow(), "错误信封必须显式排除 401 与 429 的 status 字段").toContain(
      "401 与 429 不携带 `status`",
    );
  });

  it("HTTP 401 / 429 对应的业务码恰为 3 个，均不带 status", () => {
    const statusFree = Object.entries(ERROR_HTTP)
      .filter(([, http]) => STATUS_FREE_HTTP_STATUSES.includes(http))
      .map(([code]) => code)
      .sort();
    expect(
      statusFree,
      "401 / 429 对应的业务码集合与契约不一致，error.status 的边界需重新核对",
    ).toEqual([...EXPECTED_STATUS_FREE_CODES]);
  });
});

describe("05-qa.md §3.1 认证断言 A1–A6", () => {
  it("A1–A6 全部存在且编号连续", () => {
    const ids = authAssertionRows.map((cells) => firstToken(cells[0]));
    expect(ids, "05-qa.md §3.1 的认证断言编号应为 A1–A6 且连续").toEqual([
      ...EXPECTED_AUTH_ASSERTION_IDS,
    ]);
    expect(ids, "05-qa.md §3.1 的认证断言数量应为 6").toHaveLength(6);
  });

  it("每条认证断言都有非空断言内容", () => {
    for (const cells of authAssertionRows) {
      const id = firstToken(cells[0]);
      expect((cells[1] ?? "").length, `05-qa.md §3.1 的 ${id} 缺少覆盖对象`).toBeGreaterThan(0);
      expect((cells[2] ?? "").length, `05-qa.md §3.1 的 ${id} 缺少断言内容`).toBeGreaterThan(0);
    }
  });

  it("§9 准出门禁的计数与 §3 / §3.1 一致", () => {
    expect(gateBlock, "05-qa.md §9 应声明 §3 的 11 项契约断言").toContain("11 项契约断言");
    expect(gateBlock, "05-qa.md §9 应声明 §3.1 的 6 项认证断言").toContain("6 项认证断言");
    expect(gateBlock, "05-qa.md §9 的业务码计数应与 01-common.md §8 的 20 个一致").toContain(
      "20 个业务码",
    );
  });
});

describe("05-qa.md §5.4 认证与会话负向用例", () => {
  it("至少 11 条用例", () => {
    expect(
      authNegativeRows.length,
      `05-qa.md §5.4 的认证负向用例不得少于 ${MIN_AUTH_NEGATIVE_CASES} 条`,
    ).toBeGreaterThanOrEqual(MIN_AUTH_NEGATIVE_CASES);
  });

  it("每条用例的期望码与 01-common.md §8 一致", () => {
    for (const cells of authNegativeRows) {
      const scenario = cells[0] ?? "";
      const info = expectedCodeOf(cells[1]);
      expect(ERROR_CODE, `§5.4 用例「${scenario}」引用了未定义业务码 ${info.code}`).toContain(
        info.code,
      );
      expect(
        ERROR_HTTP[info.code as ErrorCode],
        `§5.4 用例「${scenario}」的 HTTP 与契约不一致`,
      ).toBe(info.http);
    }
  });

  it("覆盖 4 个新增业务码", () => {
    for (const [code] of EXPECTED_AUTH_CODES) {
      expect(authNegativeBlock, `05-qa.md §5.4 缺少业务码 ${code} 的负向用例`).toContain(
        `\`${code}\``,
      );
    }
  });

  it("未登录读取项目内资源返 404 而非 401", () => {
    const row = authNegativeRows.find((cells) => (cells[0] ?? "").includes("未登录读取项目内资源"));
    expect(row, "05-qa.md §5.4 缺少「未登录读取项目内资源」用例").toBeDefined();
    expect(row?.[1], "该用例必须标注不得返回 401").toContain("不得 401");
    const info = expectedCodeOf(row?.[1]);
    expect(info.code, "未登录读取项目内资源应返回 not_found").toBe("not_found");
    expect(info.http, "未登录读取项目内资源应返回 404").toBe(404);
  });
});

describe("02-backend.md §14.5 限流契约", () => {
  it("限流响应为 429 rate_limited", () => {
    expect(rateLimitBlock, "02-backend.md §14.5 应声明 429 `rate_limited`").toContain(
      "429 `rate_limited`",
    );
    expect(rateLimitBlock, "限流响应不得携带剩余次数").toContain("不带剩余次数");
  });
});

describe("contracts/enums.json 与认证契约同步", () => {
  it("error_codes 为 20 条且 HTTP 映射与 ERROR_HTTP 一致", () => {
    const entries = contractsErrorCodes();
    expect(entries, "contracts/enums.json 的 error_codes 应为 20 条").toHaveLength(
      EXPECTED_ERROR_CODE_COUNT,
    );
    expect(
      entries.map((entry) => entry.code).sort(),
      "contracts/enums.json 的 error_codes 键集应等于 ERROR_CODE",
    ).toEqual(sortedCodes());
    for (const entry of entries) {
      expect(
        ERROR_HTTP[entry.code as ErrorCode],
        `contracts/enums.json 中 ${entry.code} 的 http 与 contracts/enums.ts 不一致`,
      ).toBe(entry.http);
    }
  });
});
