import { describe, expect, it } from "vitest";

import { DEFAULT_AUTH_CONFIG, createAuthConfig } from "@server/auth/config";
import {
  UNUSABLE_PASSWORD_HASH,
  createArgon2Hasher,
  isStorableHash,
  isUnusablePasswordHash,
  needsRehash,
  parseArgon2HashParams,
} from "@server/auth/password";

// 02 §14.2：Argon2id、m=64MiB、t=3、p=1；只存带算法与参数前缀的哈希串。
const config = DEFAULT_AUTH_CONFIG.password;
const hasher = createArgon2Hasher(config);
const PASSWORD = "correct horse battery";
const PHC_PREFIX = "$argon2id$v=19$m=65536,t=3,p=1$";

describe("Argon2id 哈希（02 §14.2）", () => {
  it("产物带 argon2id 与参数前缀，且不含明文", async () => {
    const hashValue = await hasher.hash(PASSWORD);

    expect(hashValue.startsWith(PHC_PREFIX)).toBe(true);
    expect(hashValue).not.toContain(PASSWORD);
    expect(parseArgon2HashParams(hashValue)).toEqual({
      memoryCost: 65_536,
      timeCost: 3,
      parallelism: 1,
    });
    expect(isStorableHash(hashValue, config)).toBe(true);
  });

  it("同一密码两次哈希不同（随机盐），但都能验证通过", async () => {
    const first = await hasher.hash(PASSWORD);
    const second = await hasher.hash(PASSWORD);

    expect(first).not.toBe(second);
    expect(await hasher.verify(first, PASSWORD)).toBe(true);
    expect(await hasher.verify(second, PASSWORD)).toBe(true);
  });

  it("错误密码验证失败", async () => {
    const hashValue = await hasher.hash(PASSWORD);

    expect(await hasher.verify(hashValue, `${PASSWORD}x`)).toBe(false);
  });

  it("哈希串损坏时返回 false 而不是抛出", async () => {
    expect(await hasher.verify("plain-text", PASSWORD)).toBe(false);
    expect(await hasher.verify("", PASSWORD)).toBe(false);
  });

  it("迁移哨兵值无法通过校验，也不被误判为合法哈希", async () => {
    expect(await hasher.verify(UNUSABLE_PASSWORD_HASH, PASSWORD)).toBe(false);
    expect(isUnusablePasswordHash(UNUSABLE_PASSWORD_HASH)).toBe(true);
    expect(isStorableHash(UNUSABLE_PASSWORD_HASH, config)).toBe(false);
    expect(needsRehash(UNUSABLE_PASSWORD_HASH, config)).toBe(true);
  });
});

describe("哈希前缀与参数解析", () => {
  it("非 argon2id 的串不可存", () => {
    const argon2i = "$argon2i$v=19$m=65536,t=3,p=1$c2FsdA$aGFzaA";

    expect(parseArgon2HashParams(argon2i)).toBeNull();
    expect(isStorableHash(argon2i, config)).toBe(false);
  });

  it("参数与配置不一致时不可存，且判定需要重算", () => {
    const weaker = "$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA";

    expect(parseArgon2HashParams(weaker)).toEqual({
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    });
    expect(isStorableHash(weaker, config)).toBe(false);
    expect(needsRehash(weaker, config)).toBe(true);
  });

  it("合法前缀的哈希不需要重算", async () => {
    const hashValue = await hasher.hash(PASSWORD);

    expect(needsRehash(hashValue, config)).toBe(false);
  });

  it("升级参数后旧哈希被判为需要重算", async () => {
    const hashValue = await hasher.hash(PASSWORD);
    const upgraded = createAuthConfig({ password: { memoryCost: 131_072 } }).password;

    expect(needsRehash(hashValue, upgraded)).toBe(true);
    expect(isStorableHash(hashValue, upgraded)).toBe(false);
  });

  it("参数段缺少字段时解析为 null", () => {
    expect(parseArgon2HashParams("$argon2id$v=19$m=65536,t=3$c2FsdA$aGFzaA")).toBeNull();
    expect(parseArgon2HashParams("$argon2id$v=19$m=0,t=3,p=1$c2FsdA$aGFzaA")).toBeNull();
  });
});
