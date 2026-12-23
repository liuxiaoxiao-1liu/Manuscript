// 邀请明文令牌只在当前页面内存中持有，不进 localStorage / sessionStorage / URL（07 §14、03 §11）。
// 与 CSRF 令牌同一原则：闭包内保存，离开页面或主动隐藏即清空。

export interface InvitationTokenHolder {
  set(token: string): void;
  get(): string | null;
  clear(): void;
}

/** 每个调用方一个实例；状态闭包在实例内，跨实例不共享。 */
export const createInvitationTokenHolder = (): InvitationTokenHolder => {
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
};
