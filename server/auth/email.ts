/**
 * 邮箱规范化（02 §14.1、01 §7）。
 *
 * 唯一键与登录查询都用 `email_normalized`：去首尾空白 + 转小写。
 * 契约没有定义邮箱语法范围，这里只做「能落库、能区分」的最小形状校验，
 * 不引入更严的 RFC 解析（更严的规则会把合法邮箱挡在注册之外，属产品口径，见交付说明「未覆盖项」）。
 */

export const MAX_EMAIL_LENGTH = 320;

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidNormalizedEmail(emailNormalized: string): boolean {
  if (emailNormalized.length === 0 || emailNormalized.length > MAX_EMAIL_LENGTH) {
    return false;
  }
  if (/\s/.test(emailNormalized)) {
    return false;
  }
  const at = emailNormalized.indexOf("@");
  if (at <= 0 || at !== emailNormalized.lastIndexOf("@")) {
    return false;
  }
  const local = emailNormalized.slice(0, at);
  const domain = emailNormalized.slice(at + 1);
  const lastDot = domain.lastIndexOf(".");
  return local.length > 0 && lastDot > 0 && lastDot < domain.length - 1;
}

/**
 * `users.display_name` 是既有必填列，而 02 §14.1 的注册载荷只有邮箱 + 密码。
 * 这里用邮箱本地部分兜底，不引入新的用户输入面；口径待 owner 在 02 §14.1 明确。
 */
export function displayNameFromEmail(emailNormalized: string): string {
  const at = emailNormalized.indexOf("@");
  return at > 0 ? emailNormalized.slice(0, at) : emailNormalized;
}
