import type { ButtonVariant } from "../../shared/ui/button";

export type MrEntryTone = "primary" | "danger" | "neutral";

export interface MrEntryLike {
  id: string;
  label: string;
  tone: MrEntryTone;
}

// 共享层把「发起人 + 主编」收敛为 end-request-*，两者语义都是「结束合并请求」（03 §3）。
// 这里对返回结果兜底去重，保证同一动作不会出现两个入口（04 §5.5）。
const END_REQUEST_IDS: ReadonlySet<string> = new Set(["end-request-withdraw", "end-request-close"]);

export const dedupeEntries = <Entry extends MrEntryLike>(entries: readonly Entry[]): Entry[] => {
  const kept: Entry[] = [];
  const seen = new Set<string>();
  let hasEndRequest = false;
  for (const entry of entries) {
    if (seen.has(entry.id)) continue;
    if (END_REQUEST_IDS.has(entry.id)) {
      if (hasEndRequest) continue;
      hasEndRequest = true;
    }
    seen.add(entry.id);
    kept.push(entry);
  }
  return kept;
};

export const entryVariant = (tone: MrEntryTone): ButtonVariant =>
  tone === "neutral" ? "secondary" : tone;
