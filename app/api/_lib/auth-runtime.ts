/**
 * 认证接口的运行时装配（07 §3、§5）。
 *
 * 生产路径从 server/config 读取配置并懒建连接池；测试可注入自定义上下文
 * （限流阈值、时钟、日志），避免路由层直接依赖 process.env（eslint 亦禁止）。
 */
import { createAuthConfig, createAuthContext, type AuthContext } from "@server/auth";
import { getConfig } from "@server/config";
import { getServiceDatabaseHandle } from "@server/services";

export interface AuthRuntime {
  readonly context: AuthContext;
  readonly secureCookies: boolean;
  /** 02 §14.5：X-Forwarded-For 右侧可信代理跳数，缺省按 1 处理。 */
  readonly trustedProxyHops?: number;
}

let override: AuthRuntime | null = null;
let cachedContext: AuthContext | null = null;

/** 测试注入点；传 null 恢复生产默认装配。 */
export function setAuthRuntime(runtime: AuthRuntime | null): void {
  override = runtime;
}

function defaultRuntime(): AuthRuntime {
  const config = getConfig();
  if (cachedContext === null) {
    // 07 §5：与只读/写服务共用同一个进程级连接池，避免 web 进程重复建池。
    cachedContext = createAuthContext({
      db: getServiceDatabaseHandle().db,
      config: createAuthConfig({
        csrfSecret: config.SESSION_SECRET,
        rateLimit: { maxKeys: config.RATE_LIMIT_MAX_KEYS },
      }),
    });
  }
  return {
    context: cachedContext,
    secureCookies: config.NODE_ENV === "production",
    trustedProxyHops: config.TRUSTED_PROXY_HOPS,
  };
}

export function getAuthRuntime(): AuthRuntime {
  return override ?? defaultRuntime();
}
