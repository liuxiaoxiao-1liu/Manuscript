import { describe, expect, it } from "vitest";
import {
  dedupeEntries,
  entryVariant,
  type MrEntryLike,
} from "../../../../app/features/mr/entry-view";

const entry = (id: string, label: string): MrEntryLike => ({
  id,
  label,
  tone: "primary",
});

describe("MR 入口渲染", () => {
  it("发起人 + 主编叠加时只保留一个「结束合并请求」入口", () => {
    const entries = [
      entry("end-request-withdraw", "结束合并请求"),
      entry("end-request-close", "结束合并请求"),
      entry("merge", "合并"),
    ];
    const deduped = dedupeEntries(entries);
    const endRequests = deduped.filter((item) => item.id.startsWith("end-request-"));
    expect(endRequests).toHaveLength(1);
    expect(deduped).toHaveLength(2);
  });

  it("重复 id 只保留第一个，且保持原有顺序", () => {
    const entries = [entry("close", "关闭"), entry("merge", "合并"), entry("close", "关闭")];
    expect(dedupeEntries(entries).map((item) => item.id)).toEqual(["close", "merge"]);
  });

  it("共享层的 tone 映射到按钮 variant", () => {
    expect(entryVariant("primary")).toBe("primary");
    expect(entryVariant("danger")).toBe("danger");
    expect(entryVariant("neutral")).toBe("secondary");
  });
});
