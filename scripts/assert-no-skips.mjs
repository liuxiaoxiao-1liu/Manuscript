#!/usr/bin/env node
// 02 §10 / 07 §10：集成测试用真实库；若因环境缺失被静默 skip，CI 必须失败而不是绿。
import { readFileSync } from "node:fs";

const file = process.argv[2] ?? "test-results.json";
let report;
try {
  report = JSON.parse(readFileSync(file, "utf8"));
} catch (error) {
  console.error(
    `无法读取测试报告 ${file}：${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(2);
}

let skipped = 0;
for (const suite of report.testResults ?? []) {
  for (const assertion of suite.assertionResults ?? []) {
    if (
      assertion.status === "pending" ||
      assertion.status === "skipped" ||
      assertion.status === "todo"
    ) {
      skipped += 1;
    }
  }
}

if (skipped > 0) {
  console.error(`存在 ${skipped} 条被跳过的测试，CI 要求 skipped = 0`);
  process.exit(1);
}
console.log("全部测试均已执行，无跳过用例");
