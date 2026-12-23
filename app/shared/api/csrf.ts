// CSRF 令牌只存内存：会话令牌与 CSRF 令牌都不允许进 localStorage / URL / 日志（07 §14、03 §11）。
// provider 由调用方显式注入，未注入时请求层不发送该头，服务端渲染路径保持零副作用。

export interface CsrfTokenStore {
  set(token: string): void;
  get(): string | null;
  clear(): void;
}

/** 每个客户端会话一个实例；状态闭包在实例内，跨实例不共享。 */
export function createCsrfTokenStore(): CsrfTokenStore {
  let token: string | null = null;

  return {
    set(next) {
      token = next.length > 0 ? next : null;
    },
    get() {
      return token;
    },
    clear() {
      token = null;
    },
  };
}
