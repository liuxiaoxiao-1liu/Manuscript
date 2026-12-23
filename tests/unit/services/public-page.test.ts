/**
 * 公开页投影的纯函数（01 §5 公开页、02 §2.1.6 墓碑、05 §3.2 C3 键集白名单）。
 */
import { describe, expect, it } from "vitest";

import { MAIN_REVISION_SOURCE } from "@server/repositories";
import type { ParagraphVersionRow } from "@server/repositories";
import {
  projectPublicParagraphs,
  toPublicProjectPage,
  type PublicProjectRecord,
} from "@server/services/public-page";

function row(
  overrides: Partial<ParagraphVersionRow> & { readonly position: number },
): ParagraphVersionRow {
  const { position, ...rest } = overrides;
  return {
    id: `version-${String(position)}`,
    projectId: "project-1",
    paragraphId: `paragraph-${String(position)}`,
    sourceType: MAIN_REVISION_SOURCE,
    sourceId: "2",
    position,
    content: `content-${String(position)}`,
    contentHash: "hash",
    isTombstone: false,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...rest,
  };
}

function collectKeys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectKeys(item, out);
    }
    return out;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out.push(key);
      collectKeys(child, out);
    }
  }
  return out;
}

describe("公开页段落投影", () => {
  it("过滤 tombstone、按 position 升序、只输出白名单三键", () => {
    const projected = projectPublicParagraphs([
      row({ position: 2, paragraphId: "p-2", content: "第三段" }),
      row({
        position: 1,
        paragraphId: "p-1",
        content: "",
        contentHash: "empty-hash",
        isTombstone: true,
      }),
      row({ position: 0, paragraphId: "p-0", content: "第一段" }),
    ]);

    expect(projected).toEqual([
      { paragraph_id: "p-0", position: 0, content: "第一段" },
      { paragraph_id: "p-2", position: 2, content: "第三段" },
    ]);
    expect(projected.map((item) => item.position)).toEqual([0, 2]);
    expect(Object.keys(projected[0] ?? {}).sort()).toEqual(["content", "paragraph_id", "position"]);
  });
});

describe("公开页顶层投影", () => {
  const project: PublicProjectRecord = {
    slug: "public-slug",
    name: "公开项目",
    intro: "简介",
    mainRevisionSeq: 2,
    mainRevisionToken: "main-token-2",
    updatedAt: new Date("2026-02-03T04:05:06.000Z"),
  };

  it("顶层键集等于白名单，revision_token 与 main_revision_token 同值", () => {
    const page = toPublicProjectPage(project, 2, [
      row({ position: 1, paragraphId: "p-1", content: "第二段" }),
      row({ position: 0, paragraphId: "p-0", content: "第一段" }),
    ]);

    expect(Object.keys(page).sort()).toEqual([
      "intro",
      "main_revision_token",
      "name",
      "paragraphs",
      "revision_token",
      "slug",
      "updated_at",
      "version_no",
    ]);
    expect(page.revision_token).toBe("main-token-2");
    expect(page.main_revision_token).toBe("main-token-2");
    expect(page.version_no).toBe(2);
    expect(page.updated_at).toBe("2026-02-03T04:05:06.000Z");
    expect(page.paragraphs.map((item) => item.position)).toEqual([0, 1]);
  });

  it("递归键扫描不出现墓碑、来源、分支、成员与自审字段", () => {
    const page = toPublicProjectPage(project, 2, [row({ position: 0, content: "正文" })]);
    const keys = collectKeys(page);
    for (const forbidden of [
      "is_tombstone",
      "content_hash",
      "source_id",
      "source_type",
      "branch_id",
      "self_review",
      "was_self_review",
      "members",
      "author_id",
    ]) {
      expect(keys).not.toContain(forbidden);
    }
  });
});
