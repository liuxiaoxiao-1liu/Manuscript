import type { MrStatus } from "@contracts/enums";
import type { ViewerRelation } from "../../shared/api/types";
import { resolveMrEntries } from "../../shared/mr/actions";
import { dedupeEntries } from "./entry-view";

// 入口集合由共享层按「状态 × 身份」求值（03-frontend §2、§3），页面只负责渲染。
export const mrEntries = (input: {
  status: MrStatus;
  viewerRelation: ViewerRelation | readonly ViewerRelation[];
}) => dedupeEntries(resolveMrEntries(input));
