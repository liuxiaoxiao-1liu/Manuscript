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

// 状态用语义底色区分，见 06-design-system「Chips & Branch Badges」。
// 关闭态的具体原因由页面用 closeReasonLabel 落文案，这里只给「已关闭」。
const TONE_CLASSES: Record<MrStatus, string> = {
  [PENDING_ASSIGNMENT]: "border-outline-variant bg-surface-container text-on-surface-variant",
  [IN_REVIEW_AWAITING_REVIEWER]: "border-outline-variant bg-primary-fixed text-on-primary-fixed",
  [IN_REVIEW_AWAITING_AUTHOR]: "border-outline-variant bg-secondary-fixed text-on-secondary-fixed",
  [APPROVED_PENDING_MERGE]: "border-outline-variant bg-primary-fixed-dim text-on-primary-fixed",
  [APPROVED_CONFLICTED]:
    "border-outline-variant bg-secondary-fixed-dim text-on-secondary-fixed-variant",
  [APPROVED_SELF]: "border-outline bg-surface-container-high text-on-surface",
  [MERGED]: "border-outline-variant bg-surface-container-low text-on-surface-variant",
  [CLOSED]: "border-outline-variant bg-surface-container text-on-surface-variant",
};

export function StatusChip({ status, viewerRelation }: StatusChipProps) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded border px-sm py-xs font-sans text-label-md",
        TONE_CLASSES[status],
      )}
    >
      {mrStatusLabel(status, viewerRelation)}
    </span>
  );
}
