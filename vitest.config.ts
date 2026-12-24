import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const resolveFromRoot = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  // tsconfig 使用 jsx: preserve 交给 Next 处理；Vitest 跑 .tsx 组件测试时用 automatic runtime。
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: {
      "@contracts": resolveFromRoot("./contracts"),
      "@server": resolveFromRoot("./server"),
      "@db": resolveFromRoot("./db"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
    // 集成用例共享同一个真实库与全局 outbox 队列（02 §6 领取语义不按业务前缀过滤），
    // 并行跑不同文件会互相领走对方的行或互相清空数据；文件串行执行保证结果确定。
    fileParallelism: false,
    hookTimeout: 120000,
    testTimeout: 60000,
    coverage: {
      provider: "v8",
      reporter: ["text-summary"],
      include: [
        "server/domain/**/*.ts",
        "server/services/**/*.ts",
        "server/auth/**/*.ts",
        "app/features/**/*.ts",
      ],
      exclude: ["**/*.d.ts"],
      // 07 §10：核心领域与服务层覆盖率下限，防止关键规则回退化。
      thresholds: {
        statements: 80,
        branches: 75,
        functions: 85,
        lines: 80,
      },
    },
  },
});
