import type { NodePgDatabase } from "drizzle-orm/node-postgres";

import type * as schema from "../../db/schema";

// 07 §3：仓储层只做数据访问与查询构造，因此对外只暴露「库」与「事务」两种上下文。
export type Database = NodePgDatabase<typeof schema>;

export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

// 只读原语允许在事务外执行（池上直查），写原语一律要求 Transaction，见 02 §6「同一事务」。
export type Executor = Database | Transaction;

export interface UniqueViolation {
  readonly code: string;
  readonly constraint?: string;
}

// 并发下唯一索引冲突是预期分支而非故障（07 §8.2 写操作必须检查影响行数），
// 因此需要把它与真正的故障区分开，交给调用方转成业务结果。
export function asUniqueViolation(error: unknown): UniqueViolation | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  const code = (error as { code?: unknown }).code;
  if (code !== "23505") {
    return null;
  }
  const constraint = (error as { constraint?: unknown }).constraint;
  return typeof constraint === "string" ? { code, constraint } : { code };
}
