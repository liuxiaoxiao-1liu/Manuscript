"use client";

import type { ThreadStatus } from "@contracts/enums";
import { notFound, useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";

import {
  DEFAULT_COMMENTS_SCOPE,
  nextThreadStatus,
  threadStatusRequest,
  type CommentsScope,
} from "../../../../../features/comments/model";
import { readCommentsPage } from "../../../../../features/comments/read";
import { sendCommentWrite } from "../../../../../features/comments/write";
import { shouldNotFound, shouldRedirectToLogin } from "../../../../../features/http/classify";
import { ApiError } from "../../../../../shared/api/client";
import type {
  CommentEntry,
  CommentListResult,
  ThreadStatusResult,
} from "../../../../../shared/api/types";
import { buildLoginHref } from "../../../../_lib/page-auth";

type Router = ReturnType<typeof useRouter>;

export interface ThreadError {
  readonly threadId: string;
  readonly error: ApiError;
}

export interface CommentsStore {
  readonly scope: CommentsScope;
  readonly setScope: Dispatch<SetStateAction<CommentsScope>>;
  readonly reloadKey: number;
  readonly setReloadKey: Dispatch<SetStateAction<number>>;
  readonly items: CommentEntry[];
  readonly setItems: Dispatch<SetStateAction<CommentEntry[]>>;
  readonly total: number;
  readonly setTotal: Dispatch<SetStateAction<number>>;
  readonly nextCursor: string | null;
  readonly setNextCursor: Dispatch<SetStateAction<string | null>>;
  readonly snapshotToken: string | null;
  readonly setSnapshotToken: Dispatch<SetStateAction<string | null>>;
  readonly loading: boolean;
  readonly setLoading: Dispatch<SetStateAction<boolean>>;
  readonly error: ApiError | null;
  readonly setError: Dispatch<SetStateAction<ApiError | null>>;
  readonly skipInitialFetchRef: RefObject<boolean>;
  readonly requestSeq: RefObject<number>;
  readonly mountedRef: RefObject<boolean>;
}

export interface ThreadState {
  readonly pendingThreadId: string | null;
  readonly setPendingThreadId: Dispatch<SetStateAction<string | null>>;
  readonly threadError: ThreadError | null;
  readonly setThreadError: Dispatch<SetStateAction<ThreadError | null>>;
}

export interface MrCommentsController {
  readonly store: CommentsStore;
  readonly thread: ThreadState;
  readonly onScopeChange: (next: CommentsScope) => void;
  readonly onLoadNext: () => void;
  readonly onToggleThread: (threadId: string, currentStatus: ThreadStatus) => void;
  readonly onCreated: () => void;
}

interface CommentsFetchArgs {
  readonly slug: string;
  readonly mrId: string;
  readonly router: Router;
  readonly currentPath: string;
  readonly store: CommentsStore;
}

interface CommentsRequest {
  readonly slug: string;
  readonly mrId: string;
  readonly scope: CommentsScope;
  readonly router: Router;
  readonly currentPath: string;
  readonly isCancelled: () => boolean;
  readonly setters: {
    readonly setLoading: Dispatch<SetStateAction<boolean>>;
    readonly setError: Dispatch<SetStateAction<ApiError | null>>;
    readonly setItems: Dispatch<SetStateAction<CommentEntry[]>>;
    readonly setTotal: Dispatch<SetStateAction<number>>;
    readonly setNextCursor: Dispatch<SetStateAction<string | null>>;
    readonly setSnapshotToken: Dispatch<SetStateAction<string | null>>;
  };
}

function useCommentsStore(initial: CommentListResult | null): CommentsStore {
  const [scope, setScope] = useState<CommentsScope>(DEFAULT_COMMENTS_SCOPE);
  const [reloadKey, setReloadKey] = useState(0);
  const [items, setItems] = useState<CommentEntry[]>(initial?.items ?? []);
  const [total, setTotal] = useState(initial?.total ?? 0);
  const [nextCursor, setNextCursor] = useState<string | null>(initial?.next_cursor ?? null);
  const [snapshotToken, setSnapshotToken] = useState<string | null>(
    initial?.snapshot_token ?? null,
  );
  const [loading, setLoading] = useState(initial === null);
  const [error, setError] = useState<ApiError | null>(null);
  const skipInitialFetchRef = useRef(initial !== null);
  const requestSeq = useRef(0);
  const mountedRef = useRef(true);
  return {
    scope,
    setScope,
    reloadKey,
    setReloadKey,
    items,
    setItems,
    total,
    setTotal,
    nextCursor,
    setNextCursor,
    snapshotToken,
    setSnapshotToken,
    loading,
    setLoading,
    error,
    setError,
    skipInitialFetchRef,
    requestSeq,
    mountedRef,
  };
}

function useThreadState(): ThreadState {
  const [pendingThreadId, setPendingThreadId] = useState<string | null>(null);
  const [threadError, setThreadError] = useState<ThreadError | null>(null);
  return { pendingThreadId, setPendingThreadId, threadError, setThreadError };
}

function useUnmountInvalidation(
  requestSeq: RefObject<number>,
  mountedRef: RefObject<boolean>,
): void {
  useEffect(() => {
    return () => {
      mountedRef.current = false;
      requestSeq.current += 1;
    };
  }, [requestSeq, mountedRef]);
}

function handlePageFailure(
  failure: ApiError,
  router: Router,
  currentPath: string,
  setError: Dispatch<SetStateAction<ApiError | null>>,
): void {
  if (shouldRedirectToLogin(failure.code)) {
    router.push(buildLoginHref(currentPath));
    return;
  }
  if (shouldNotFound(failure.code)) {
    notFound();
    return;
  }
  setError(failure);
}

async function loadComments(request: CommentsRequest): Promise<void> {
  const result = await readCommentsPage(request.slug, request.mrId, request.scope);
  if (request.isCancelled()) return;
  request.setters.setLoading(false);
  if (result.kind === "failure") {
    handlePageFailure(result.error, request.router, request.currentPath, request.setters.setError);
    return;
  }
  request.setters.setItems(result.data.items);
  request.setters.setTotal(result.data.total);
  request.setters.setNextCursor(result.data.next_cursor);
  request.setters.setSnapshotToken(result.data.snapshot_token);
}

function useCommentsFetch(args: CommentsFetchArgs): void {
  const { slug, mrId, router, currentPath, store } = args;
  const { scope, reloadKey, skipInitialFetchRef, requestSeq, mountedRef } = store;
  const { setLoading, setError, setItems, setTotal, setNextCursor, setSnapshotToken } = store;
  useUnmountInvalidation(requestSeq, mountedRef);

  useEffect(() => {
    if (skipInitialFetchRef.current) {
      skipInitialFetchRef.current = false;
      return;
    }
    let cancelled = false;
    void loadComments({
      slug,
      mrId,
      scope,
      router,
      currentPath,
      isCancelled: () => cancelled,
      setters: { setLoading, setError, setItems, setTotal, setNextCursor, setSnapshotToken },
    });
    return () => {
      cancelled = true;
    };
  }, [
    slug,
    mrId,
    scope,
    reloadKey,
    router,
    currentPath,
    skipInitialFetchRef,
    setLoading,
    setError,
    setItems,
    setTotal,
    setNextCursor,
    setSnapshotToken,
  ]);
}

function resetPageState(store: CommentsStore, thread: ThreadState): void {
  store.requestSeq.current += 1;
  store.setItems([]);
  store.setTotal(0);
  store.setNextCursor(null);
  store.setSnapshotToken(null);
  store.setError(null);
  thread.setThreadError(null);
  store.setLoading(true);
}

interface PageArgs {
  readonly slug: string;
  readonly mrId: string;
  readonly router: Router;
  readonly currentPath: string;
  readonly store: CommentsStore;
}

async function loadNextCommentsPage(args: PageArgs): Promise<void> {
  const { store } = args;
  if (store.nextCursor === null || store.loading) return;
  const cursor = store.nextCursor;
  const seq = store.requestSeq.current + 1;
  store.requestSeq.current = seq;
  store.setLoading(true);
  store.setError(null);
  const paging =
    store.snapshotToken === null ? { cursor } : { cursor, snapshotToken: store.snapshotToken };
  const result = await readCommentsPage(args.slug, args.mrId, store.scope, paging);
  // 切换 scope / 重新加载 / 卸载后丢弃旧响应，避免把旧范围数据追加到新列表。
  if (!store.mountedRef.current || store.requestSeq.current !== seq) return;
  store.setLoading(false);
  if (result.kind === "failure") {
    handlePageFailure(result.error, args.router, args.currentPath, store.setError);
    return;
  }
  store.setItems((previous) => [...previous, ...result.data.items]);
  store.setTotal(result.data.total);
  store.setNextCursor(result.data.next_cursor);
  store.setSnapshotToken(result.data.snapshot_token);
}

interface ToggleArgs extends PageArgs {
  readonly threadId: string;
  readonly currentStatus: ThreadStatus;
  readonly thread: ThreadState;
}

async function toggleThreadStatus(args: ToggleArgs): Promise<void> {
  if (args.thread.pendingThreadId !== null) return;
  args.thread.setPendingThreadId(args.threadId);
  args.thread.setThreadError(null);
  try {
    const result = await sendCommentWrite<ThreadStatusResult>(
      threadStatusRequest(
        args.slug,
        args.mrId,
        args.threadId,
        nextThreadStatus(args.currentStatus),
      ),
    );
    // 同步回写最新状态，刷新或重新拉取后以列表返回的 thread_status 为准（02 §11.1）。
    args.store.setItems((previous) =>
      previous.map((entry) =>
        entry.thread_id === args.threadId ? { ...entry, thread_status: result.status } : entry,
      ),
    );
  } catch (cause) {
    if (!(cause instanceof ApiError)) throw cause;
    if (shouldRedirectToLogin(cause.code)) {
      args.router.push(buildLoginHref(args.currentPath));
      return;
    }
    // 任务口径：讨论串 PATCH 的 403/404 原位提示，不跳统一 404 页。
    args.thread.setThreadError({ threadId: args.threadId, error: cause });
  } finally {
    args.thread.setPendingThreadId(null);
  }
}

interface ActionsArgs extends PageArgs {
  readonly thread: ThreadState;
}

function createCommentsActions(args: ActionsArgs) {
  const onScopeChange = (next: CommentsScope): void => {
    if (next === args.store.scope) return;
    args.store.setScope(next);
    resetPageState(args.store, args.thread);
  };
  const onLoadNext = (): void => {
    void loadNextCommentsPage(args);
  };
  const onToggleThread = (threadId: string, currentStatus: ThreadStatus): void => {
    void toggleThreadStatus({ ...args, threadId, currentStatus });
  };
  const onCreated = (): void => {
    resetPageState(args.store, args.thread);
    args.store.setReloadKey((value) => value + 1);
  };
  return { onScopeChange, onLoadNext, onToggleThread, onCreated };
}

export function useMrComments(
  slug: string,
  mrId: string,
  initialComments: CommentListResult | null,
): MrCommentsController {
  const router = useRouter();
  const currentPath = `/projects/${encodeURIComponent(slug)}/mrs/${encodeURIComponent(mrId)}`;
  const store = useCommentsStore(initialComments);
  const thread = useThreadState();
  useCommentsFetch({ slug, mrId, router, currentPath, store });
  return {
    store,
    thread,
    ...createCommentsActions({ slug, mrId, router, currentPath, store, thread }),
  };
}
