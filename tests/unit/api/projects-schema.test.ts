/**
 * 项目 / 分支写载荷形状的单元测试（02 §3.1、01 §8）。
 *
 * 只验字段与长度口径；角色、成员与段落存在性由命令层守卫判定，不在此层。
 */
import { describe, expect, it } from "vitest";

import {
  MAX_BRANCH_NAME_LENGTH,
  MAX_PROJECT_INTRO_LENGTH,
  MAX_PROJECT_NAME_LENGTH,
  MAX_PROJECT_SLUG_LENGTH,
  parseBranchCommitBody,
  parseCreateBranchBody,
  parseCreateProjectBody,
} from "@server/api";

describe("parseCreateProjectBody", () => {
  it("接受合法最小载荷与带 intro 载荷", () => {
    const minimal = parseCreateProjectBody({ slug: "novel-1", name: "小说" });
    expect(minimal.ok).toBe(true);
    if (minimal.ok) {
      expect(minimal.data).toEqual({ slug: "novel-1", name: "小说" });
    }
    const withIntro = parseCreateProjectBody({ slug: "novel-1", name: "小说", intro: "简介" });
    expect(withIntro.ok).toBe(true);
    if (withIntro.ok) {
      expect(withIntro.data.intro).toBe("简介");
    }
  });

  it("slug 仅接受 1–64 位小写字母数字与连字符且首尾非连字符", () => {
    const accepted = ["a", "a-b", "0-9", "a".repeat(MAX_PROJECT_SLUG_LENGTH)];
    for (const slug of accepted) {
      expect(parseCreateProjectBody({ slug, name: "名" }).ok).toBe(true);
    }
    const rejected = [
      "",
      "A",
      "-a",
      "a-",
      "a_b",
      "a.b",
      "a b",
      "a".repeat(MAX_PROJECT_SLUG_LENGTH + 1),
    ];
    for (const slug of rejected) {
      expect(parseCreateProjectBody({ slug, name: "名" }).ok).toBe(false);
    }
  });

  it("name 非空、非空白且不超过 128 字符", () => {
    expect(parseCreateProjectBody({ slug: "ok", name: "" }).ok).toBe(false);
    expect(parseCreateProjectBody({ slug: "ok", name: "   " }).ok).toBe(false);
    expect(
      parseCreateProjectBody({ slug: "ok", name: "名".repeat(MAX_PROJECT_NAME_LENGTH) }).ok,
    ).toBe(true);
    expect(
      parseCreateProjectBody({ slug: "ok", name: "名".repeat(MAX_PROJECT_NAME_LENGTH + 1) }).ok,
    ).toBe(false);
  });

  it("intro 长度上限 512 且拒绝多余字段", () => {
    expect(
      parseCreateProjectBody({
        slug: "ok",
        name: "名",
        intro: "简".repeat(MAX_PROJECT_INTRO_LENGTH),
      }).ok,
    ).toBe(true);
    expect(
      parseCreateProjectBody({
        slug: "ok",
        name: "名",
        intro: "简".repeat(MAX_PROJECT_INTRO_LENGTH + 1),
      }).ok,
    ).toBe(false);
    expect(parseCreateProjectBody({ slug: "ok", name: "名", extra: 1 }).ok).toBe(false);
  });
});

describe("parseCreateBranchBody", () => {
  it("接受 1–128 字符且无控制字符的名称", () => {
    expect(parseCreateBranchBody({ name: "分支一" }).ok).toBe(true);
    expect(parseCreateBranchBody({ name: "a".repeat(MAX_BRANCH_NAME_LENGTH) }).ok).toBe(true);
  });

  it("拒绝空串、超长、控制字符与多余字段", () => {
    const rejected: unknown[] = [
      {},
      { name: "" },
      { name: "a".repeat(MAX_BRANCH_NAME_LENGTH + 1) },
      { name: "含\u0001控制符" },
      { name: "含\n换行" },
      { name: "分支", extra: 1 },
    ];
    for (const body of rejected) {
      expect(parseCreateBranchBody(body).ok).toBe(false);
    }
  });
});

describe("parseBranchCommitBody", () => {
  it("接受完整段落快照（含新段落 null）", () => {
    const result = parseBranchCommitBody({
      paragraphs: [
        { paragraph_id: null, content: "新段" },
        { paragraph_id: "p-1", content: "旧段" },
      ],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.paragraphs).toHaveLength(2);
    }
  });

  it("空数组视为全删快照并可通过形状校验", () => {
    expect(parseBranchCommitBody({ paragraphs: [] }).ok).toBe(true);
  });

  it("拒绝重复的 paragraph_id、缺失字段、多余字段与错误类型", () => {
    const rejected: unknown[] = [
      {},
      { paragraphs: "not-array" },
      { paragraphs: [{ content: "缺 id" }] },
      { paragraphs: [{ paragraph_id: null }] },
      { paragraphs: [{ paragraph_id: 1, content: "类型错" }] },
      { paragraphs: [{ paragraph_id: null, content: "多余", extra: 1 }] },
      {
        paragraphs: [
          { paragraph_id: "p-1", content: "甲" },
          { paragraph_id: "p-1", content: "乙" },
        ],
      },
      { paragraphs: [], extra: 1 },
    ];
    for (const body of rejected) {
      expect(parseBranchCommitBody(body).ok).toBe(false);
    }
  });
});
