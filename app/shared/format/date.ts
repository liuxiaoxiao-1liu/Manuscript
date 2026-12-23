// 日期格式化。时间一律按 UTC 处理与展示，不做本地时区换算（01-common §7、07 §17）。
// 对外投影的日期按 UTC 向下取整到日。

const DATE_LENGTH = 10;

function toValidDate(iso: string): Date | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date;
}

/** UTC 日期（YYYY-MM-DD），即 01 §7 的「按 UTC 向下取整到日」。 */
export function formatUtcDate(iso: string): string {
  const date = toValidDate(iso);
  if (date === null) {
    return "";
  }
  return date.toISOString().slice(0, DATE_LENGTH);
}

/** UTC 日期时间（YYYY-MM-DD HH:mm），用于列表行与操作记录。 */
export function formatUtcDateTime(iso: string): string {
  const date = toValidDate(iso);
  if (date === null) {
    return "";
  }
  const day = date.toISOString().slice(0, DATE_LENGTH);
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `${day} ${hours}:${minutes}`;
}
