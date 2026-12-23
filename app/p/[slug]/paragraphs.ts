import type { PublicParagraph } from "../../shared/api/types";

/**
 * 公开页只渲染已合并主干的正文段落：按 position 升序输出，并过滤空正文，
 * 避免渲染无意义的空 `<p>`；不修改入参，内容原样保留，由 React 文本节点转义。
 * 依据见 01-common §5、02-backend §2.1.4 / §2.1.6、03-frontend §13。
 */
export const orderPublicParagraphs = (paragraphs: readonly PublicParagraph[]): PublicParagraph[] =>
  paragraphs
    .filter((paragraph) => paragraph.content.trim().length > 0)
    .sort((left, right) => {
      if (left.position !== right.position) return left.position - right.position;
      if (left.paragraph_id < right.paragraph_id) return -1;
      if (left.paragraph_id > right.paragraph_id) return 1;
      return 0;
    });
