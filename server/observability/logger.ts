export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const REDACT_KEY = /token|secret|password|authorization|cookie/i;
const MAX_DEPTH = 6;

function sanitizeValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (depth >= MAX_DEPTH) {
    return "[max-depth]";
  }
  if (seen.has(value)) {
    return "[circular]";
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1, seen));
  }

  const safe: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    safe[key] = REDACT_KEY.test(key) ? "[redacted]" : sanitizeValue(item, depth + 1, seen);
  }
  return safe;
}

function sanitize(fields: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    safe[key] = REDACT_KEY.test(key) ? "[redacted]" : sanitizeValue(value, 0, new WeakSet());
  }
  return safe;
}

export interface Logger {
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

// 07 §4：结构化日志，统一字段，敏感键默认脱敏；保留字段最后写入，业务字段不能伪造。
export function createLogger(
  service: string,
  minimumLevel: LogLevel,
  now: () => Date = () => new Date(),
): Logger {
  function emit(level: LogLevel, message: string, fields: Record<string, unknown> = {}): void {
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[minimumLevel]) {
      return;
    }
    const line = {
      ...sanitize(fields),
      timestamp: now().toISOString(),
      level,
      service,
      message,
    };
    process.stdout.write(`${JSON.stringify(line)}\n`);
  }

  return {
    debug: (message, fields) => emit("debug", message, fields),
    info: (message, fields) => emit("info", message, fields),
    warn: (message, fields) => emit("warn", message, fields),
    error: (message, fields) => emit("error", message, fields),
  };
}
