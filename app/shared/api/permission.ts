// permission_version 只用于「发现权限变了」，不用于缓存权限结论（03-frontend §6）。
// 不提供模块级单例：apiFetch 也会在 RSC 里被调用，服务端进程内模块状态会跨请求、跨用户共享，
// 既会串号也会让监听者永驻（07 §5）。需要失效通知的调用方各自持有实例。

export type PermissionVersionListener = (version: number) => void;

export interface PermissionTracker {
  /**
   * 观察一次响应里的 permission_version。
   * 返回 true 表示版本变化，调用方应丢弃本地资源数据并重新拉取当前页（03 §6）。
   */
  observe(value: unknown): boolean;
  /** 注册失效回调，返回取消注册函数。 */
  subscribe(listener: PermissionVersionListener): () => void;
  /** null 表示该实例还没见过 permission_version。 */
  getVersion(): number | null;
  /** 退出登录或复用实例时清空版本与监听者。 */
  reset(): void;
}

/**
 * 创建一个独立的权限版本跟踪器。
 * 客户端每个会话一个，服务端每次请求一个；两者不共享任何状态。
 */
export function createPermissionTracker(): PermissionTracker {
  let version: number | null = null;
  const listeners = new Set<PermissionVersionListener>();

  return {
    observe(value) {
      if (typeof value !== "number" || !Number.isInteger(value)) {
        return false;
      }
      if (version === null) {
        version = value;
        return false;
      }
      if (value === version) {
        return false;
      }
      // 契约保证该值单调递增（01 §7），因此任何不相等都按变化处理。
      version = value;
      for (const listener of listeners) {
        listener(value);
      }
      return true;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getVersion() {
      return version;
    },
    reset() {
      version = null;
      listeners.clear();
    },
  };
}
