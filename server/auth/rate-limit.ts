/**
 * 认证接口限流（02 §14.5）。
 *
 * 存储是**进程内存**的滑动窗口：多实例部署时每个实例各自计数，阈值等效放大 N 倍。
 * 这是本模块已知的单实例限制（07 §5「限流熔断」只要求本地限流，跨实例共享计数
 * 需要 Redis 或数据库表，属部署形态决策，见交付说明「未覆盖项」）。
 */

export interface RateLimiter {
  /** 窗口内已记录次数。 */
  count(key: string): number;
  /** `count >= limit` 即视为超阈值，本次请求必须拒绝。 */
  isLimited(key: string, limit: number): boolean;
  record(key: string): void;
  reset(key?: string): void;
}

export interface SlidingWindowOptions {
  readonly windowMs: number;
  readonly clock: () => Date;
}

interface Bucket {
  hits: number[];
}

export function createSlidingWindowLimiter(options: SlidingWindowOptions): RateLimiter {
  const { windowMs, clock } = options;
  const buckets = new Map<string, Bucket>();

  function prune(bucket: Bucket, nowMs: number): void {
    const cutoff = nowMs - windowMs;
    // 滚动窗口：只保留「当前时刻 - 窗口」之后的事件，窗口边界随每次访问前移。
    bucket.hits = bucket.hits.filter((hit) => hit > cutoff);
  }

  function bucketOf(key: string, nowMs: number): Bucket {
    const existing = buckets.get(key);
    if (existing === undefined) {
      const created: Bucket = { hits: [] };
      buckets.set(key, created);
      return created;
    }
    prune(existing, nowMs);
    return existing;
  }

  function countOf(key: string): number {
    const bucket = buckets.get(key);
    if (bucket === undefined) {
      return 0;
    }
    prune(bucket, clock().getTime());
    return bucket.hits.length;
  }

  return {
    count: countOf,
    isLimited(key: string, limit: number): boolean {
      if (!Number.isInteger(limit) || limit < 1) {
        throw new TypeError(`限流阈值必须是正整数，实际为 ${String(limit)}（02 §14.5）`);
      }
      return countOf(key) >= limit;
    },
    record(key: string): void {
      const nowMs = clock().getTime();
      bucketOf(key, nowMs).hits.push(nowMs);
    },
    reset(key?: string): void {
      if (key === undefined) {
        buckets.clear();
        return;
      }
      buckets.delete(key);
    },
  };
}

/**
 * 02 §14.5 的两个维度用不同前缀隔离，避免「邮箱恰好等于某个 IP 字面量」这类串桶；
 * 登录按 IP 计尝试、按邮箱计失败，注册只按 IP 计尝试。
 */
export function loginIpKey(sourceIp: string): string {
  return `login:ip:${sourceIp}`;
}

export function loginEmailKey(emailNormalized: string): string {
  return `login:email:${emailNormalized}`;
}

export function registerIpKey(sourceIp: string): string {
  return `register:ip:${sourceIp}`;
}
