// 登录成功后的回跳目标白名单（07-engineering-standards.md §14：只允许站内相对路径）。
// 拒绝绝对地址、协议相对地址与反斜杠变体，非法值统一回我的项目。
export const DEFAULT_AUTH_NEXT = "/my-projects";

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
// 只允许已知站内页面前缀，避免 next=/api/...、/login 循环或其它非页面路径。
const ALLOWED_PREFIX =
  /^\/(?:my-projects|notifications|workbench|invitations|projects|p)(?:[/?#]|$)/;
const LOGIN_LOOP_PATHS = /^\/(?:login|register)(?:[/?#]|$)/;

export const resolveNextPath = (raw: string | null | undefined): string => {
  if (typeof raw !== "string") return DEFAULT_AUTH_NEXT;
  const value = raw.trim();
  if (value.length === 0) return DEFAULT_AUTH_NEXT;
  if (!value.startsWith("/")) return DEFAULT_AUTH_NEXT;
  if (value.startsWith("//")) return DEFAULT_AUTH_NEXT;
  if (value.startsWith("/\\")) return DEFAULT_AUTH_NEXT;
  if (value.includes("\\")) return DEFAULT_AUTH_NEXT;
  if (CONTROL_CHARS.test(value)) return DEFAULT_AUTH_NEXT;
  if (LOGIN_LOOP_PATHS.test(value)) return DEFAULT_AUTH_NEXT;
  if (!ALLOWED_PREFIX.test(value)) return DEFAULT_AUTH_NEXT;
  return value;
};
