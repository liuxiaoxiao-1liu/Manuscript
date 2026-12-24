import { MR_STATUS, type MrStatus } from "@contracts/enums";

import type { ViewerRelation } from "../api/types";
import { mrStatusLabel } from "../mr/labels";
import { cx } from "./cx";

export interface StatusChipProps {
  status: MrStatus;
  viewerRelation?: ViewerRelation | undefined;
}

const [
  PENDING_ASSIGNMENT,
  IN_REVIEW_AWAITING_REVIEWER,
  IN_REVIEW_AWAITING_AUTHOR,
  APPROVED_PENDING_MERGE,
  APPROVED_CONFLICTED,
  APPROVED_SELF,
  MERGED,
  CLOSED,
] = MR_STATUS;

// 状态芯片统一为白色 5% 底 + 1px 彩色描边（06-design-system「Chips / badges」）。
// 关闭态的具体原因由页面用 closeReasonLabel 落文案，这里只给「已关闭」。
const TONE_CLASSES: Record<MrStatus, string> = {
  [PENDING_ASSIGNMENT]: "border-outline-variant bg-white/[0.05] text-on-surface-secondary",
  [IN_REVIEW_AWAITING_REVIEWER]: "border-amber-line/60 bg-white/[0.05] text-amber-text",
  [IN_REVIEW_AWAITING_AUTHOR]: "border-secondary/70 bg-white/[0.05] text-on-secondary-fixed",
  [APPROVED_PENDING_MERGE]: "border-moss-line/70 bg-white/[0.05] text-moss-text",
  [APPROVED_CONFLICTED]: "border-secondary/70 bg-white/[0.05] text-on-secondary-fixed",
  [APPROVED_SELF]: "border-on-surface/40 bg-white/[0.05] text-on-surface",
  [MERGED]: "border-outline-variant bg-white/[0.05] text-on-surface-variant",
  [CLOSED]: "border-outline-variant bg-white/[0.05] text-on-surface-variant",
};

export function StatusChip({ status, viewerRelation }: StatusChipProps) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-[8px] border px-2 py-[2px] font-sans text-[11px] font-semibold leading-4 backdrop-blur-sm",
        TONE_CLASSES[status],
      )}
    >
      {mrStatusLabel(status, viewerRelation)}
    </span>
  );
}
