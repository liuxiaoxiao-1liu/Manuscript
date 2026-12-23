"use client";

import type { ThreadStatus } from "@contracts/enums";
import { notFound, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import {
  COMMENTS_SCOPE_OPTIONS,
  DEFAULT_COMMENTS_SCOPE,
  groupComments,
  nextThreadStatus,
  threadStatusRequest,
  type CommentsScope,
} from "../../../../../features/comments/model";
import { readCommentsPage } from "../../../../../features/comments/read";
import { sendCommentWrite } from "../../../../../features/comments/write";
import { shouldNotFound, shouldRedirectToLogin } from "../../../../../features/http/classify";
import { EmptyBlock } from "../../../../../features/ui/blocks";
import { ApiError } from "../../../../../shared/api/client";
import type { CommentEntry, ThreadStatusResult } from "../../../../../shared/api/types";
import { AsyncState } from "../../../../../shared/ui/async-state";
import { Button } from "../../../../../shared/ui/button";
import { Card } from "../../../../../shared/ui/card";
import { ErrorNotice } from "../../../../../shared/ui/error-notice";
import { buildLoginHref } from "../../../../_lib/page-auth";
import { CommentForm } from "./comment-form";
import { CommentItem } from "./comment-item";
import { ThreadGroup } from "./thread-group";

export interface MrCommentsProps {
  readonly slug: string;
  readonly mrId: string;
  readonly canToggleThread: boolean;
}

/** MR 详情评论与讨论串区块：拉取评论、切换轮次范围、发表评论与切换讨论串状态。 */
export function MrComments({ slug, mrId, canToggleThread }: MrCommentsProps) {
  const router = useRouter();
  const currentPath = `/projects/${encodeURIComponent(slug)}/mrs/${encodeURIComponent(mrId)}`;
  const [scope, setScope] = useState<CommentsScope>(DEFAULT_COMMENTS_SCOPE);
  const [reloadKey, setReloadKey] = useState(0);
  const [items, setItems] = useState<CommentEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [snapshotToken, setSnapshotToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [pendingThreadId, setPendingThreadId] = useState<string | null>(null);
  const [threadError, setThreadError] = useState<{ threadId: string; error: ApiError } | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    void readCommentsPage(slug, mrId, scope).then((result) => {
      if (cancelled) return;
      setLoading(false);
      if (result.kind === "failure") {
        if (shouldRedirectToLogin(result.error.code)) {
          router.push(buildLoginHref(currentPath));
          return;
        }
        if (shouldNotFound(result.error.code)) {
          notFound();
          return;
        }
        setError(result.error);
        return;
      }
      setItems(result.data.items);
      setTotal(result.data.total);
      setNextCursor(result.data.next_cursor);
      setSnapshotToken(result.data.snapshot_token);
    });
    return () => {
      cancelled = true;
    };
  }, [slug, mrId, scope, reloadKey, router, currentPath]);

  const resetPageState = (): void => {
    setItems([]);
    setTotal(0);
    setNextCursor(null);
    setSnapshotToken(null);
    setError(null);
    setThreadError(null);
    setLoading(true);
  };

  const handleScopeChange = (next: CommentsScope): void => {
    if (next === scope) return;
    setScope(next);
    resetPageState();
  };

  const handlePageFailure = (failure: ApiError): void => {
    if (shouldRedirectToLogin(failure.code)) {
      router.push(buildLoginHref(currentPath));
      return;
    }
    if (shouldNotFound(failure.code)) {
      notFound();
      return;
    }
    setError(failure);
  };

  const loadNextPage = async (): Promise<void> => {
    if (nextCursor === null || loading) return;
    const cursor = nextCursor;
    setLoading(true);
    setError(null);
    const paging = snapshotToken === null ? { cursor } : { cursor, snapshotToken };
    const result = await readCommentsPage(slug, mrId, scope, paging);
    setLoading(false);
    if (result.kind === "failure") {
      handlePageFailure(result.error);
      return;
    }
    setItems((previous) => [...previous, ...result.data.items]);
    setTotal(result.data.total);
    setNextCursor(result.data.next_cursor);
    setSnapshotToken(result.data.snapshot_token);
  };

  const toggleThread = async (threadId: string, currentStatus: ThreadStatus): Promise<void> => {
    if (pendingThreadId !== null) return;
    setPendingThreadId(threadId);
    setThreadError(null);
    try {
      const result = await sendCommentWrite<ThreadStatusResult>(
        threadStatusRequest(slug, mrId, threadId, nextThreadStatus(currentStatus)),
      );
      // 同步回写最新状态，刷新或重新拉取后以列表返回的 thread_status 为准（02 §11.1）。
      setItems((previous) =>
        previous.map((entry) =>
          entry.thread_id === threadId ? { ...entry, thread_status: result.status } : entry,
        ),
      );
    } catch (cause) {
      if (!(cause instanceof ApiError)) throw cause;
      if (shouldRedirectToLogin(cause.code)) {
        router.push(buildLoginHref(currentPath));
        return;
      }
      // 任务口径：讨论串 PATCH 的 403/404 原位提示，不跳统一 404 页。
      setThreadError({ threadId, error: cause });
    } finally {
      setPendingThreadId(null);
    }
  };

  const handleCreated = (): void => {
    resetPageState();
    setReloadKey((value) => value + 1);
  };

  const grouped = groupComments(items);

  return (
    <section className="space-y-md">
      <div className="flex flex-wrap items-center justify-between gap-sm">
        <h2 className="font-serif text-title-md text-on-surface">评论与讨论串</h2>
        <div role="group" aria-label="轮次范围" className="flex flex-wrap gap-sm">
          {COMMENTS_SCOPE_OPTIONS.map((option) => (
            <Button
              key={option.value}
              size="sm"
              variant={scope === option.value ? "primary" : "secondary"}
              aria-pressed={scope === option.value}
              onClick={() => handleScopeChange(option.value)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      </div>

      {loading && items.length === 0 ? <AsyncState state="loading" /> : null}
      {error === null ? null : <ErrorNotice code={error.code} requestId={error.requestId} />}
      {!loading && error === null && items.length === 0 ? <EmptyBlock message="暂无评论" /> : null}

      {grouped.threads.map((thread) => {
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
              if (thread.status !== null) void toggleThread(thread.threadId, thread.status);
            }}
          />
        );
      })}

      {grouped.general.length === 0 ? null : (
        <div className="space-y-sm">
          {grouped.general.map((comment) => (
            <CommentItem key={comment.comment_id} comment={comment} />
          ))}
        </div>
      )}

      {total > 0 ? <p className="text-body-sm text-on-surface-variant">共 {total} 条评论</p> : null}
      {nextCursor === null || error !== null ? null : (
        <Button
          variant="secondary"
          size="sm"
          disabled={loading}
          onClick={() => void loadNextPage()}
        >
          {loading ? "加载中…" : "下一页"}
        </Button>
      )}

      <Card title="发表评论">
        <CommentForm slug={slug} mrId={mrId} onCreated={handleCreated} />
      </Card>
    </section>
  );
}
