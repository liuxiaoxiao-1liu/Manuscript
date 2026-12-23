/**
 * 列表查询入参：`cursor`、`snapshot_token`、`page_size`。
 *
 * 页大小上下界复用 HTTP 层的常量，避免同一上限在仓库里出现第二个数字
 * （02 §10；AGENTS.md D-10 的同类风险）。
 */
import { z } from "zod";
import { PAGE_SIZE_MAX, PAGE_SIZE_MIN } from "../http/pagination";
import { opaqueTokenSchema } from "./identifiers";
import { DEFAULT_PAGE_SIZE } from "./limits";
import { parseWith } from "./result";
import type { ParseResult } from "./result";

const DECIMAL_DIGITS = /^[0-9]+$/;

/**
 * 查询串里的数字都是字符串，但调用方也可能直接传数字。
 * 只接受规范十进制整数串：`1.5`、`1e2`、`+30`、`-5` 一律不转换，
 * 交给 `z.number().int()` 拒绝，避免 `Number()` 的宽松语义放过非法值。
 */
function normalizePageSize(input: unknown): unknown {
  if (input === undefined || input === null) {
    return DEFAULT_PAGE_SIZE;
  }
  if (typeof input !== "string") {
    return input;
  }
  const trimmed = input.trim();
  if (trimmed === "") {
    return DEFAULT_PAGE_SIZE;
  }
  return DECIMAL_DIGITS.test(trimmed) ? Number(trimmed) : input;
}

export const pageSizeSchema = z.preprocess(
  normalizePageSize,
  z.number().int().min(PAGE_SIZE_MIN).max(PAGE_SIZE_MAX),
);

export const listQuerySchema = z.strictObject({
  cursor: opaqueTokenSchema.optional(),
  snapshot_token: opaqueTokenSchema.optional(),
  page_size: pageSizeSchema,
});

export type ListQuery = z.output<typeof listQuerySchema>;

export function parseListQuery(input: unknown): ParseResult<ListQuery> {
  return parseWith(listQuerySchema, input);
}
