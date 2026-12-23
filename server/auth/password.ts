import { hash as argon2Hash, verify as argon2Verify } from "@node-rs/argon2";

import type { PasswordConfig } from "./config";

/**
 * 密码原语（02 §14.2）。
 *
 * 只做「策略校验 + Argon2id 哈希」，不做账号存在性判断；登录中性响应靠调用方
 * 在未知邮箱路径上执行一次等价校验来保证（02 §14.2「校验」）。
 */

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(passwordHash: string, password: string): Promise<boolean>;
}

export function createArgon2Hasher(config: PasswordConfig): PasswordHasher {
  return {
    async hash(password: string): Promise<string> {
      // 不传 algorithm：该库的默认算法就是 Argon2id（02 §14.2）。
      // 依赖默认值而不是 `Algorithm.Argon2id` 是因为它是 ambient const enum，
      // 在 isolatedModules 下不可引用；「产物必须是 argon2id」由 tests/unit/auth 的
      // PHC 前缀断言钉住，默认值一旦变化会立即失败。
      return argon2Hash(password, {
        memoryCost: config.memoryCost,
        timeCost: config.timeCost,
        parallelism: config.parallelism,
      });
    },
    async verify(passwordHash: string, password: string): Promise<boolean> {
      try {
        return await argon2Verify(passwordHash, password);
      } catch {
        // 哈希损坏或格式非法按「不匹配」处理：异常不能冒到接口层变成 500，
        // 也不能让不同故障形态产生不同响应（01 §8 统一口径）。
        return false;
      }
    },
  };
}

/** 02 §14.2：只校验长度与非法控制字符，不强制字符类别、不裁剪内部空白。 */
export type PasswordPolicyViolation = "too_short" | "too_long" | "control_character";

const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

/** 02 §14.2 的「码点」不是 UTF-16 长度：12 个 emoji 是合法的 12 个码点。 */
export function countCodePoints(value: string): number {
  return [...value].length;
}

export function checkPasswordPolicy(
  password: string,
  config: PasswordConfig,
): PasswordPolicyViolation | null {
  if (CONTROL_CHARACTER_PATTERN.test(password)) {
    return "control_character";
  }
  const length = countCodePoints(password);
  if (length < config.minLength) {
    return "too_short";
  }
  if (length > config.maxLength) {
    return "too_long";
  }
  return null;
}

/**
 * 02 §14.2：迁移回填无密码存量行用的哨兵值。
 * 非 PHC 格式，Argon2 校验抛错后按不匹配处理，且 isStorableHash / needsRehash
 * 不会把它误判为合法哈希；登录路径识别该值后走与「邮箱不存在」等价的拒绝路径。
 */
export const UNUSABLE_PASSWORD_HASH = "!unusable-password-hash";

export function isUnusablePasswordHash(passwordHash: string): boolean {
  return passwordHash === UNUSABLE_PASSWORD_HASH;
}

export interface Argon2HashParams {
  readonly memoryCost: number;
  readonly timeCost: number;
  readonly parallelism: number;
}

const PHC_PATTERN = /^\$argon2id\$v=(\d+)\$m=(\d+),t=(\d+),p=(\d+)\$/;

/**
 * 02 §14.2「只存带算法与参数前缀的哈希串」：解析失败说明格式不符合契约
 * （例如缺参数前缀或用了其他算法），这种值既不能存也不该被信任。
 */
export function parseArgon2HashParams(passwordHash: string): Argon2HashParams | null {
  const matched = PHC_PATTERN.exec(passwordHash);
  if (matched === null) {
    return null;
  }
  const memoryCost = Number(matched[2]);
  const timeCost = Number(matched[3]);
  const parallelism = Number(matched[4]);
  if (![memoryCost, timeCost, parallelism].every((value) => Number.isInteger(value) && value > 0)) {
    return null;
  }
  return { memoryCost, timeCost, parallelism };
}

export function isStorableHash(passwordHash: string, config: PasswordConfig): boolean {
  const params = parseArgon2HashParams(passwordHash);
  if (params === null) {
    return false;
  }
  return (
    params.memoryCost === config.memoryCost &&
    params.timeCost === config.timeCost &&
    params.parallelism === config.parallelism
  );
}

/** 02 §14.2：升级参数时在登录成功路径上按新参数重算哈希。 */
export function needsRehash(passwordHash: string, config: PasswordConfig): boolean {
  return !isStorableHash(passwordHash, config);
}

/**
 * 02 §14.2：落库前统一校验「带算法与参数前缀」，避免某条写路径漏检把裸串写进库。
 * Argon2 是重计算，必须在事务外完成（07 §8.2「事务内禁止做大量计算」）。
 */
export async function hashPasswordForStorage(
  hasher: PasswordHasher,
  config: PasswordConfig,
  password: string,
): Promise<string> {
  const hashValue = await hasher.hash(password);
  if (!isStorableHash(hashValue, config)) {
    throw new TypeError("哈希器返回的串缺少 02 §14.2 要求的算法与参数前缀");
  }
  return hashValue;
}
