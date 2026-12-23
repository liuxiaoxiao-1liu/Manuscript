import { expect } from "vitest";
import type { ParseResult, ValidationIssue } from "@server/api";

/** 断言通过并返回解析结果，失败时把 issues 打进断言信息，便于直接定位。 */
export function expectOk<T>(result: ParseResult<T>): T {
  if (!result.ok) {
    throw new Error(`期望解析通过，实际 issues：${JSON.stringify(result.issues)}`);
  }
  return result.data;
}

export function expectIssues(result: ParseResult<unknown>): ValidationIssue[] {
  if (result.ok) {
    throw new Error(`期望解析失败，实际通过：${JSON.stringify(result.data)}`);
  }
  return result.issues;
}

/** 断言 issues 的路径序列（含顺序），不接受「只要有一条错误就算过」。 */
export function expectIssuePaths(result: ParseResult<unknown>, paths: readonly string[]): void {
  expect(expectIssues(result).map((issue) => issue.path)).toEqual([...paths]);
}

/** 断言只有一条 issue 落在指定路径，并返回它，便于继续断言 message。 */
export function expectSingleIssue(result: ParseResult<unknown>, path: string): ValidationIssue {
  const issues = expectIssues(result);
  expect(issues).toHaveLength(1);
  const [issue] = issues;
  if (issue === undefined) {
    throw new Error("期望至少一条 issue，实际为空");
  }
  expect(issue.path).toBe(path);
  return issue;
}
