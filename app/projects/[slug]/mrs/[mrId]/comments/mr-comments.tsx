"use client";

import type { ThreadStatus } from "@contracts/enums";

import {
  COMMENTS_SCOPE_OPTIONS,
  groupComments,
  type CommentThread,
  type CommentsScope,
} from "../../../../../features/comments/model";
import { EmptyBlock } from "../../../../../features/ui/blocks";
import type { CommentEntry, CommentListResult } from "../../../../../shared/api/types";
import { AsyncState } from "../../../../../shared/ui/async-state";
import { Button } from "../../../../../shared/ui/button";
import { Card } from "../../../../../shared/ui/card";
import { ErrorNotice } from "../../../../../shared/ui/error-notice";
import { CommentForm } from "./comment-form";
import { CommentItem } from "./comment-item";
import { ThreadGroup } from "./thread-group";
import { useMrComments, type ThreadError } from "./use-mr-comments";

export interface MrCommentsProps {
  readonly slug: string;
  readonly mrId: string;
  readonly canToggleThread: boolean;
  /** 03 §8：RSC 预取的首批评论，避免首屏只剩「加载中…」再发起客户端请求。 */
  readonly initialComments?: CommentListResult | null;
}

function CommentsHeader({
  scope,
  onScopeChange,
}: {
  readonly scope: CommentsScope;
  readonly onScopeChange: (next: CommentsScope) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-sm">
      <h2 className="font-sans text-title-md font-semibold text-on-surface">评论与讨论串</h2>
      <div role="group" aria-label="轮次范围" className="flex flex-wrap gap-sm">
        {COMMENTS_SCOPE_OPTIONS.map((option) => (
          <Button
            key={option.value}
            size="sm"
            variant={scope === option.value ? "primary" : "secondary"}
            aria-pressed={scope === option.value}
            onClick={() => onScopeChange(option.value)}
          >
            {option.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

interface ThreadListProps {
  readonly threads: readonly CommentThread[];
  readonly canToggleThread: boolean;
  readonly pendingThreadId: string | null;
  readonly threadError: ThreadError | null;
  readonly onToggle: (threadId: string, status: ThreadStatus) => void;
}

function ThreadList({
  threads,
  canToggleThread,
  pendingThreadId,
  threadError,
  onToggle,
}: ThreadListProps) {
  return (
    <>
      {threads.map((thread) => {
        const threadFailure =
          threadError !== null && threadError.threadId === thread.threadId
            ? threadError.error
            : null;
        return (
          <ThreadGroup
            key={thread.threadId}
            thread={thread}
            status={thread.status}
            canToggle={canToggleThread}
            disabled={pendingThreadId !== null}
            busy={pendingThreadId === thread.threadId}
            error={threadFailure}
            onToggle={() => {
              if (thread.status !== null) onToggle(thread.threadId, thread.status);
            }}
          />
        );
      })}
    </>
  );
}

function GeneralComments({ comments }: { readonly comments: readonly CommentEntry[] }) {
  if (comments.length === 0) return null;
  return (
    <div className="space-y-sm">
      {comments.map((comment) => (
        <CommentItem key={comment.comment_id} comment={comment} />
      ))}
    </div>
  );
}

function CommentsFooter({
  total,
  nextCursor,
  loading,
  hasError,
  onLoadNext,
}: {
  readonly total: number;
  readonly nextCursor: string | null;
  readonly loading: boolean;
  readonly hasError: boolean;
  readonly onLoadNext: () => void;
}) {
  return (
    <>
      {total > 0 ? <p className="text-body-sm text-on-surface-variant">共 {total} 条评论</p> : null}
      {nextCursor === null || hasError ? null : (
        <Button variant="secondary" size="sm" disabled={loading} onClick={onLoadNext}>
          {loading ? "加载中…" : "下一页"}
        </Button>
      )}
    </>
  );
}

/** MR 详情评论与讨论串区块：拉取评论、切换轮次范围、发表评论与切换讨论串状态。 */
export function MrComments({
  slug,
  mrId,
  canToggleThread,
  initialComments = null,
}: MrCommentsProps) {
  const controller = useMrComments(slug, mrId, initialComments);
  const { store, thread } = controller;
  const grouped = groupComments(store.items);

  return (
    <section className="space-y-md">
      <CommentsHeader scope={store.scope} onScopeChange={controller.onScopeChange} />

      {store.loading && store.items.length === 0 ? <AsyncState state="loading" /> : null}
      {store.error === null ? null : (
        <ErrorNotice code={store.error.code} requestId={store.error.requestId} />
      )}
      {!store.loading && store.error === null && store.items.length === 0 ? (
        <EmptyBlock message="暂无评论" />
      ) : null}

      <ThreadList
        threads={grouped.threads}
        canToggleThread={canToggleThread}
        pendingThreadId={thread.pendingThreadId}
        threadError={thread.threadError}
        onToggle={controller.onToggleThread}
      />
      <GeneralComments comments={grouped.general} />

      <CommentsFooter
        total={store.total}
        nextCursor={store.nextCursor}
        loading={store.loading}
        hasError={store.error !== null}
        onLoadNext={controller.onLoadNext}
      />

      <Card title="发表评论">
        <CommentForm slug={slug} mrId={mrId} onCreated={controller.onCreated} />
      </Card>
    </section>
  );
}
