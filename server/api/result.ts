/**
 * 解析结果的统一形状。
 *
 * 校验失败只产出 issues，不产出业务错误码：码与 HTTP 的映射归 HTTP 层
 * （01 §8、07 §6），本层若也定义一套就会形成第二份事实源（AGENTS.md D-1 / D-10）。
 */
import type { z } from "zod";

export interface ValidationIssue {
  /** 以点号连接的字段路径；根级错误（例如 body 不是对象）为空串。 */
  path: string;
  message: string;
}

export type ParseResult<T> = { ok: true; data: T } | { ok: false; issues: ValidationIssue[] };

/**
 * Zod 的 path 是分段数组，数组下标形如 `[0]`，对象键用点号连接，
 * 便于测试与会话层直接定位到字段，而不是只判断「有错误」。
 */
export function formatIssuePath(path: readonly PropertyKey[]): string {
  let formatted = "";
  for (const segment of path) {
    if (typeof segment === "number") {
      formatted += `[${segment}]`;
      continue;
    }
    formatted += formatted === "" ? String(segment) : `.${String(segment)}`;
  }
  return formatted;
}

export function toValidationIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: formatIssuePath(issue.path ?? []),
    message: issue.message,
  }));
}

/** 唯一的解析入口：safeParse 不抛异常，本函数也不抛。 */
export function parseWith<S extends z.ZodType>(
  schema: S,
  input: unknown,
): ParseResult<z.output<S>> {
  const result = schema.safeParse(input);
  if (result.success) {
    return { ok: true, data: result.data };
  }
  return { ok: false, issues: toValidationIssues(result.error) };
}
