import { ERROR_CODE, type ErrorCode } from "../../contracts/enums";

// 01 §7：错误信封只认业务码，不认 HTTP 状态；本模块只做「从生成物取到认证相关码」，
// 不复制取值（AGENTS.md D-10）。02 §14 的认证段在 01 §8 里连续排在表尾，
// 偏移与顺序由 tests/unit/auth/error-codes.test.ts 逐条钉住，顺序一变立即失败。
const AUTH_BLOCK_SIZE = 4;

function authCode(index: number): ErrorCode {
  const code = ERROR_CODE[ERROR_CODE.length - AUTH_BLOCK_SIZE + index];
  if (code === undefined) {
    throw new TypeError("contracts/enums 的 ERROR_CODE 缺少认证段，见 01 §8");
  }
  return code;
}

/** 400：注册邮箱已存在、入参校验失败（01 §8）。 */
export const INVALID_REQUEST = authCode(0);

/** 401：未登录或会话失效，仅认证接口与显式登录入口（01 §8）。 */
export const UNAUTHENTICATED = authCode(1);

/** 401：登录失败统一口径，不区分邮箱不存在与密码错误（01 §8）。 */
export const INVALID_CREDENTIALS = authCode(2);

/** 429：登录 / 注册触发限流（01 §8、02 §14.5）。 */
export const RATE_LIMITED = authCode(3);

export type { ErrorCode };
