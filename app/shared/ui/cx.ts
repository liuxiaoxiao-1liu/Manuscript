export type ClassValue = string | false | null | undefined;

/** 拼接类名，过滤空值，保持调用点可读。 */
export function cx(...values: ClassValue[]): string {
  return values
    .filter((value): value is string => typeof value === "string" && value.length > 0)
    .join(" ");
}
