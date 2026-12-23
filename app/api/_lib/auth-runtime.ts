/**
 * 认证接口的运行时装配（07 §3、§5）。
 *
 * 生产路径从 server/config 读取配置并懒建连接池；测试可注入自定义上下文
 * （限流阈值、时钟、日志），避免路由层直接依赖 process.env（eslint 亦禁止）。
 */
import { createDatabase, type DatabaseHandle } from "@db/client";
import { createAuthContext, type AuthContext } from "@server/auth";
import { getConfig } from "@server/config";

export interface AuthRuntime {
  readonly context: AuthContext;
  readonly secureCookies: boolean;
}

let override: AuthRuntime | null = null;
let cachedHandle: DatabaseHandle | null = null;
let cachedContext: AuthContext | null = null;

/** 测试注入点；传 null 恢复生产默认装配。 */
export function setAuthRuntime(runtime: AuthRuntime | null): void {
  override = runtime;
}

function defaultRuntime(): AuthRuntime {
  const config = getConfig();
  if (cachedHandle === null) {
    cachedHandle = createDatabase(config.DATABASE_URL, config.DB_POOL_MAX);
  }
  if (cachedContext === null) {
    cachedContext = createAuthContext({ db: cachedHandle.db });
  }
  return {
    context: cachedContext,
    secureCookies: config.NODE_ENV === "production",
  };
}

export function getAuthRuntime(): AuthRuntime {
  return override ?? defaultRuntime();
}
