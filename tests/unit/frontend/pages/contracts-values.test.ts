import { MR_STATUS, PROJECT_ROLE } from "@contracts/enums";
import { describe, expect, it } from "vitest";
import { ROLE, STATUS, roleLabel } from "../../../../app/features/contracts/values";

describe("枚举派生常量", () => {
  it("状态常量表覆盖 8 个状态且与生成物一致", () => {
    expect(Object.keys(STATUS)).toHaveLength(MR_STATUS.length);
    expect(Object.keys(STATUS).sort()).toEqual([...MR_STATUS].sort());
    expect(STATUS.merged).toBe("merged");
    expect(STATUS.closed).toBe("closed");
  });

  it("角色常量表覆盖全部项目角色", () => {
    expect(Object.keys(ROLE).sort()).toEqual([...PROJECT_ROLE].sort());
  });

  it("角色文案与 01-common §2 一致且非空", () => {
    expect(roleLabel(ROLE.OWNER)).toBe("主编");
    expect(roleLabel(ROLE.AUTHOR)).toBe("作者");
    expect(roleLabel(ROLE.REVIEWER)).toBe("审稿人");
    expect(roleLabel(ROLE.READER)).toBe("读者");
    for (const role of PROJECT_ROLE) {
      expect(roleLabel(role).length).toBeGreaterThan(0);
    }
  });
});
