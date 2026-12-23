import { describe, expect, it } from "vitest";
import { orderPublicParagraphs } from "../../../../app/p/[slug]/paragraphs";
import type { PublicParagraph } from "../../../../app/shared/api/types";

const paragraph = (
  overrides: Partial<PublicParagraph> &
    Pick<PublicParagraph, "paragraph_id" | "position" | "content">,
): PublicParagraph => ({ ...overrides });

describe("公开页段落排序与过滤", () => {
  it("按 position 升序输出，输入乱序不影响顺序", () => {
    const input: PublicParagraph[] = [
      paragraph({ paragraph_id: "p-3", position: 2, content: "第三段" }),
      paragraph({ paragraph_id: "p-1", position: 0, content: "第一段" }),
      paragraph({ paragraph_id: "p-2", position: 1, content: "第二段" }),
    ];

    expect(orderPublicParagraphs(input).map((item) => item.paragraph_id)).toEqual([
      "p-1",
      "p-2",
      "p-3",
    ]);
  });

  it("同 position 时按 paragraph_id 稳定排序", () => {
    const input: PublicParagraph[] = [
      paragraph({ paragraph_id: "b", position: 1, content: "乙" }),
      paragraph({ paragraph_id: "a", position: 1, content: "甲" }),
    ];

    expect(orderPublicParagraphs(input).map((item) => item.paragraph_id)).toEqual(["a", "b"]);
  });

  it("过滤空正文与纯空白段落，保留正文原样字符", () => {
    const input: PublicParagraph[] = [
      paragraph({ paragraph_id: "empty", position: 0, content: "" }),
      paragraph({ paragraph_id: "blank", position: 1, content: "   \n\t " }),
      paragraph({
        paragraph_id: "safe",
        position: 2,
        content: "正文 <script>alert(1)</script> & 实体保持原样",
      }),
    ];

    const result = orderPublicParagraphs(input);
    expect(result).toEqual([
      {
        paragraph_id: "safe",
        position: 2,
        content: "正文 <script>alert(1)</script> & 实体保持原样",
      },
    ]);
  });

  it("空列表返回空数组且不修改入参", () => {
    const input: PublicParagraph[] = [
      paragraph({ paragraph_id: "p-b", position: 2, content: "后段" }),
      paragraph({ paragraph_id: "p-a", position: 1, content: "前段" }),
    ];

    expect(orderPublicParagraphs([])).toEqual([]);
    orderPublicParagraphs(input);
    expect(input.map((item) => item.paragraph_id)).toEqual(["p-b", "p-a"]);
  });
});
