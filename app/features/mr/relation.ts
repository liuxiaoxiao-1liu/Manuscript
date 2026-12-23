// 「我与该 MR 的关系」→ 界面身份文案，优先级与取值见 03-frontend §3。

import type { ViewerRelation } from "../../shared/api/types";

const RELATION_LABELS: Record<ViewerRelation, string> = {
  author: "发起人",
  collaborator: "协作者",
  assignee: "被指派审稿人",
  owner: "主编",
  reader: "读者",
};

export const viewerRelationLabel = (relation: ViewerRelation): string => RELATION_LABELS[relation];
