import type { Logger } from "@server/observability/logger";

/** 测试用静默日志器：避免路由/服务日志污染测试输出。 */
export const silentLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};
