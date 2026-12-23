import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import * as schema from "./schema";

export interface DatabaseHandle {
  pool: Pool;
  db: ReturnType<typeof drizzle<typeof schema>>;
}

// 07 §5：连接池必须有上限与获取超时；worker 与 web 使用各自独立的池。
export function createDatabase(connectionString: string, maxConnections: number): DatabaseHandle {
  const pool = new Pool({
    connectionString,
    max: maxConnections,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 15000,
  });
  return { pool, db: drizzle(pool, { schema }) };
}
