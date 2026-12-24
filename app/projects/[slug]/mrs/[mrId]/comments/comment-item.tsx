import { Chip } from "../../../../../features/ui/blocks";
import type { CommentEntry } from "../../../../../shared/api/types";
import { formatUtcDateTime } from "../../../../../shared/format/date";
import { cx } from "../../../../../shared/ui/cx";

/**
 * 单条评论：只渲染轮次、正文纯文本、UTC 时间与作废标记（03-frontend §8）。
 * 正文用文本节点，禁止 innerHTML（07-engineering-standards §14）。
 */
export function CommentItem({ comment }: { readonly comment: CommentEntry }) {
  return (
    <article
      id={`comment-${comment.comment_id}`}
      className={cx(
        "rounded border p-md backdrop-blur-sm",
        comment.voided
          ? "border-outline-variant bg-surface-container text-on-surface-variant"
          : "border-outline-variant bg-surface-container-lowest text-on-surface",
      )}
    >
      <div className="flex flex-wrap items-center gap-sm">
        <Chip>第 {comment.round_number} 轮</Chip>
        {comment.voided ? <Chip tone="secondary">已作废</Chip> : null}
        {comment.paragraph_id === null ? null : <Chip>段落：{comment.paragraph_id}</Chip>}
        <span className="text-body-sm text-on-surface-variant">
          {formatUtcDateTime(comment.created_at)} UTC
        </span>
      </div>
      <p className="mt-sm whitespace-pre-wrap text-body-md">{comment.body}</p>
    </article>
  );
}
