"use client";

import type { ThreadStatus } from "@contracts/enums";

import { threadActionLabel, type CommentThread } from "../../../../../features/comments/model";
import { Chip } from "../../../../../features/ui/blocks";
import type { ApiError } from "../../../../../shared/api/client";
import { Button } from "../../../../../shared/ui/button";
import { ErrorNotice } from "../../../../../shared/ui/error-notice";
import { CommentItem } from "./comment-item";

export interface ThreadGroupProps {
  readonly thread: CommentThread;
  readonly status: ThreadStatus | null;
  readonly canToggle: boolean;
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly error: ApiError | null;
  readonly onToggle: () => void;
}

/** 讨论串：按 thread_id 聚合评论，提供「标记已解决 / 重新打开」入口（03-frontend §8）。 */
export function ThreadGroup({
  thread,
  status,
  canToggle,
  disabled,
  busy,
  error,
  onToggle,
}: ThreadGroupProps) {
  return (
    <div className="space-y-sm rounded border border-outline-variant bg-surface-container-low p-md">
      <header className="flex flex-wrap items-center justify-between gap-sm">
        <div className="flex flex-wrap items-center gap-sm">
          <h3 className="text-label-md text-on-surface-variant">讨论串</h3>
          {thread.paragraphId === null ? null : <Chip>段落：{thread.paragraphId}</Chip>}
        </div>
        {status === null || !canToggle ? null : (
          <Button
            variant="secondary"
            size="sm"
            disabled={disabled}
            aria-busy={busy ? true : undefined}
            onClick={onToggle}
          >
            {threadActionLabel(status)}
          </Button>
        )}
      </header>
      {error === null ? null : <ErrorNotice code={error.code} requestId={error.requestId} />}
      <div className="space-y-sm">
        {thread.comments.map((comment) => (
          <CommentItem key={comment.comment_id} comment={comment} />
        ))}
      </div>
    </div>
  );
}
