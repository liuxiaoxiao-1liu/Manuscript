import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const resolveFromRoot = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@contracts": resolveFromRoot("./contracts"),
      "@server": resolveFromRoot("./server"),
      "@db": resolveFromRoot("./db"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // 集成用例共享同一个真实库与全局 outbox 队列（02 §6 领取语义不按业务前缀过滤），
    // 并行跑不同文件会互相领走对方的行或互相清空数据；文件串行执行保证结果确定。
    fileParallelism: false,
    hookTimeout: 120000,
    testTimeout: 60000,
  },
});
