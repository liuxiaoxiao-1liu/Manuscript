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

const DEFAULT_MAX_KEYS = 10_000;

export interface SlidingWindowOptions {
  readonly windowMs: number;
  readonly clock: () => Date;
  /** 02 §14.5：键数上限，超限先清理过期桶，仍超限按最早写入淘汰，防止内存无界增长。 */
  readonly maxKeys?: number;
}

interface Bucket {
  hits: number[];
}

interface LimiterState {
  readonly buckets: Map<string, Bucket>;
  readonly windowMs: number;
  readonly maxKeys: number;
}

function prune(bucket: Bucket, nowMs: number, windowMs: number): void {
  const cutoff = nowMs - windowMs;
  // 滚动窗口：只保留「当前时刻 - 窗口」之后的事件，窗口边界随每次访问前移。
  bucket.hits = bucket.hits.filter((hit) => hit > cutoff);
}

function makeRoom(state: LimiterState, nowMs: number): void {
  if (state.buckets.size < state.maxKeys) {
    return;
  }
  for (const [key, bucket] of state.buckets) {
    prune(bucket, nowMs, state.windowMs);
    if (bucket.hits.length === 0) {
      state.buckets.delete(key);
    }
  }
  // Map 保持插入顺序：仍超限时按最早写入淘汰。
  while (state.buckets.size >= state.maxKeys) {
    const oldest = state.buckets.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    state.buckets.delete(oldest);
  }
}

function bucketOf(state: LimiterState, key: string, nowMs: number): Bucket {
  const existing = state.buckets.get(key);
  if (existing === undefined) {
    makeRoom(state, nowMs);
    const created: Bucket = { hits: [] };
    state.buckets.set(key, created);
    return created;
  }
  prune(existing, nowMs, state.windowMs);
  return existing;
}

function countOf(state: LimiterState, key: string, clock: () => Date): number {
  const bucket = state.buckets.get(key);
  if (bucket === undefined) {
    return 0;
  }
  prune(bucket, clock().getTime(), state.windowMs);
  return bucket.hits.length;
}

export function createSlidingWindowLimiter(options: SlidingWindowOptions): RateLimiter {
  const { windowMs, clock } = options;
  const maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS;
  if (!Number.isInteger(maxKeys) || maxKeys < 1) {
    throw new TypeError(`限流键数上限必须是正整数，实际为 ${String(maxKeys)}（02 §14.5）`);
  }
  const state: LimiterState = { buckets: new Map(), windowMs, maxKeys };
  return {
    count: (key) => countOf(state, key, clock),
    isLimited(key: string, limit: number): boolean {
      if (!Number.isInteger(limit) || limit < 1) {
        throw new TypeError(`限流阈值必须是正整数，实际为 ${String(limit)}（02 §14.5）`);
      }
      return countOf(state, key, clock) >= limit;
    },
    record(key: string): void {
      const nowMs = clock().getTime();
      bucketOf(state, key, nowMs).hits.push(nowMs);
    },
    reset(key?: string): void {
      if (key === undefined) {
        state.buckets.clear();
        return;
      }
      state.buckets.delete(key);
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
