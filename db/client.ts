import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import * as schema from "./schema";

export interface DatabaseHandle {
  pool: Pool;
  db: ReturnType<typeof drizzle<typeof schema>>;
}

export interface CreateDatabaseOptions {
  /** 连接池后台 idle client 报错时的回调；缺省写结构化错误到 stderr，避免未处理 error 事件杀死进程。 */
  readonly onPoolError?: (error: Error) => void;
}

// 07 §5：连接池必须有上限与获取超时；worker 与 web 使用各自独立的池。
export function createDatabase(
  connectionString: string,
  maxConnections: number,
  options: CreateDatabaseOptions = {},
): DatabaseHandle {
  const pool = new Pool({
    connectionString,
    max: maxConnections,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 15000,
  });
  // pg 的 Pool 在 idle client 出错时触发 error 事件；无监听会抛未捕获异常导致进程退出。
  pool.on("error", (error) => {
    if (options.onPoolError !== undefined) {
      options.onPoolError(error);
      return;
    }
    process.stderr.write(
      `${JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "error",
        service: "db",
        message: "postgres pool error",
        error: { name: error.name, message: error.message },
      })}\n`,
    );
  });
  return { pool, db: drizzle(pool, { schema }) };
}
