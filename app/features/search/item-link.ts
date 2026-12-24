// 搜索结果三类条目的来源文案与落地链接（03-frontend §5、04-uiux §2）。

import type { ProjectSearchItem } from "../../shared/api/types";

export const searchItemSourceLabel = (item: ProjectSearchItem): string => {
  if (item.kind === "comment") {
    return "评论";
  }
  if (item.source === "branch") {
    return "分支段落";
  }
  return "主干段落";
};

/** 段落按来源落分支页 / 公开页，评论落对应 MR 详情；所有路径段做 URL 编码，并带定位锚点。 */
export const searchItemHref = (slug: string, item: ProjectSearchItem): string => {
  const encodedSlug = encodeURIComponent(slug);
  if (item.kind === "comment") {
    return `/projects/${encodedSlug}/mrs/${encodeURIComponent(item.mr_id)}#comment-${encodeURIComponent(item.comment_id)}`;
  }
  if (item.source === "branch") {
    return `/projects/${encodedSlug}/branches/${encodeURIComponent(item.branch_id)}#paragraph-${encodeURIComponent(item.paragraph_id)}`;
  }
  return `/p/${encodedSlug}#paragraph-${encodeURIComponent(item.paragraph_id)}`;
};

export const searchItemKey = (item: ProjectSearchItem): string => {
  if (item.kind === "comment") {
    return `comment:${item.mr_id}:${item.comment_id}`;
  }
  if (item.source === "branch") {
    return `branch:${item.branch_id}:${item.paragraph_id}`;
  }
  return `main:${item.paragraph_id}`;
};
