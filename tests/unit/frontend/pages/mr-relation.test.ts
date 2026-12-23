import { describe, expect, it } from "vitest";

import { viewerRelationLabel } from "../../../../app/features/mr/relation";
import type { ViewerRelation } from "../../../../app/shared/api/types";

const CASES: ReadonlyArray<readonly [ViewerRelation, string]> = [
  ["author", "发起人"],
  ["collaborator", "协作者"],
  ["assignee", "被指派审稿人"],
  ["owner", "主编"],
  ["reader", "读者"],
];

describe("viewerRelationLabel 关系文案（03-frontend §3）", () => {
  it.each(CASES)("%s 显示「%s」", (relation, expected) => {
    expect(viewerRelationLabel(relation)).toBe(expected);
  });
});
