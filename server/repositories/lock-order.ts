// 锁序的唯一事实源是 02 §5：项目行 → MR 行 → 主干行。仓储层只负责「按这个顺序取锁」，
// 取锁顺序一旦反了就会与成员移除、合并等链路交叉成死锁，所以这里落成可执行的常量与检查。
export const LOCK_ORDER = ["project", "merge_request", "main_revision"] as const;

export type LockTarget = (typeof LOCK_ORDER)[number];

export class LockOrderViolation extends Error {
  public constructor(
    public readonly previous: LockTarget,
    public readonly attempted: LockTarget,
  ) {
    super(`锁序违规：已持有 ${previous}，又尝试获取 ${attempted}（02 §5）`);
    this.name = "LockOrderViolation";
  }
}

export function lockRank(target: LockTarget): number {
  return LOCK_ORDER.indexOf(target);
}

export interface LockTracker {
  acquire(target: LockTarget): void;
  acquired(): readonly LockTarget[];
}

// 一个事务一个 tracker；仓储的取锁原语在真正发 SQL 前先登记，顺序错了当场抛错，
// 避免把死锁留到生产环境才暴露（07 §8.2 禁止新增反向取锁）。
// 重复获取已持有的锁是幂等的（Postgres 行锁可重入），不记录也不判违规。
export function createLockTracker(): LockTracker {
  const stack: LockTarget[] = [];
  return {
    acquire(target: LockTarget): void {
      if (stack.includes(target)) {
        return;
      }
      const previous = stack.at(-1);
      if (previous !== undefined && lockRank(target) < lockRank(previous)) {
        throw new LockOrderViolation(previous, target);
      }
      stack.push(target);
    },
    acquired(): readonly LockTarget[] {
      return [...stack];
    },
  };
}
