"use client";

import type { MrStatus } from "@contracts/enums";
import { notFound, useRouter } from "next/navigation";
import { useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";

import {
  CONFIRM_REMOVE_COLLABORATOR,
  entryConfirmMessage,
} from "../../../../features/mr/action-confirm";
import {
  classifyActionError,
  type ActionErrorDecision,
} from "../../../../features/mr/action-error";
import {
  addCollaboratorRequest,
  createClientRequestId,
  mrEntryParamKind,
  mrEntryRequest,
  removeCollaboratorRequest,
  type MrEntryRequestParams,
  type MrRequestSpec,
} from "../../../../features/mr/action-requests";
import { sendWriteRequest } from "../../../../features/write/write-client";
import { ApiError } from "../../../../shared/api/client";
import type { ViewerRelation } from "../../../../shared/api/types";
import type { MrEntry, MrEntryId } from "../../../../shared/mr/actions";
import { buildLoginHref } from "../../../_lib/page-auth";

type Router = ReturnType<typeof useRouter>;

type ConfirmTarget =
  | {
      readonly kind: "entry";
      readonly entryId: MrEntryId;
      readonly message: string;
      readonly request: MrRequestSpec;
    }
  | { readonly kind: "remove-collaborator"; readonly userId: string; readonly message: string };

export interface ActionsState {
  readonly pendingKey: string | null;
  readonly setPendingKey: Dispatch<SetStateAction<string | null>>;
  readonly error: ActionErrorDecision | null;
  readonly setError: Dispatch<SetStateAction<ActionErrorDecision | null>>;
  readonly inputError: string | null;
  readonly setInputError: Dispatch<SetStateAction<string | null>>;
  readonly confirmTarget: ConfirmTarget | null;
  readonly setConfirmTarget: Dispatch<SetStateAction<ConfirmTarget | null>>;
  readonly inputEntryId: MrEntryId | null;
  readonly setInputEntryId: Dispatch<SetStateAction<MrEntryId | null>>;
  readonly assigneeInput: string;
  readonly setAssigneeInput: Dispatch<SetStateAction<string>>;
  readonly showCollaborators: boolean;
  readonly setShowCollaborators: Dispatch<SetStateAction<boolean>>;
  readonly collaboratorUserId: string;
  readonly setCollaboratorUserId: Dispatch<SetStateAction<string>>;
  readonly removeUserId: string;
  readonly setRemoveUserId: Dispatch<SetStateAction<string>>;
  readonly pendingRef: RefObject<boolean>;
  readonly mergeRequestIdRef: RefObject<string | null>;
}

export interface MrActionsArgs {
  readonly slug: string;
  readonly mrId: string;
  readonly status: MrStatus;
  readonly viewerRelations: readonly ViewerRelation[];
  readonly mainRevisionToken: string;
}

export interface MrActionsController {
  readonly state: ActionsState;
  readonly pending: boolean;
  readonly mergeDisabled: boolean;
  readonly onEntryClick: (entry: MrEntry) => void;
  readonly onConfirm: () => void;
  readonly onAssigneeSubmit: () => void;
  readonly onAddCollaborator: () => void;
  readonly onRemoveCollaboratorClick: () => void;
  readonly onCancelAssignee: () => void;
  readonly onCancelConfirm: () => void;
}

interface ActionsContext {
  readonly slug: string;
  readonly mrId: string;
  readonly status: MrStatus;
  readonly viewerRelations: readonly ViewerRelation[];
  readonly mainRevisionToken: string;
  readonly router: Router;
  readonly currentPath: string;
  readonly state: ActionsState;
  readonly refresh: () => void;
}

function useActionsState(): ActionsState {
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [error, setError] = useState<ActionErrorDecision | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null);
  const [inputEntryId, setInputEntryId] = useState<MrEntryId | null>(null);
  const [assigneeInput, setAssigneeInput] = useState("");
  const [showCollaborators, setShowCollaborators] = useState(false);
  const [collaboratorUserId, setCollaboratorUserId] = useState("");
  const [removeUserId, setRemoveUserId] = useState("");
  // 同步锁防同一渲染帧内双击穿透；合并幂等键在一次合并意图内保持稳定，重试不换新 id。
  const pendingRef = useRef(false);
  const mergeRequestIdRef = useRef<string | null>(null);
  return {
    pendingKey,
    setPendingKey,
    error,
    setError,
    inputError,
    setInputError,
    confirmTarget,
    setConfirmTarget,
    inputEntryId,
    setInputEntryId,
    assigneeInput,
    setAssigneeInput,
    showCollaborators,
    setShowCollaborators,
    collaboratorUserId,
    setCollaboratorUserId,
    removeUserId,
    setRemoveUserId,
    pendingRef,
    mergeRequestIdRef,
  };
}

function resolveMergeRequestId(ref: RefObject<string | null>): string {
  ref.current ??= createClientRequestId();
  return ref.current;
}

async function runMrRequest(
  ctx: ActionsContext,
  request: MrRequestSpec,
  key: string,
): Promise<void> {
  const state = ctx.state;
  if (state.pendingRef.current) return;
  state.pendingRef.current = true;
  state.setPendingKey(key);
  state.setError(null);
  state.setInputError(null);
  try {
    // 统一走 sendWriteRequest：CSRF 注入、403 重取令牌重试、permission_version 追踪一致。
    await sendWriteRequest<void>(request);
    if (request.path.endsWith("/merge")) {
      state.mergeRequestIdRef.current = null;
    }
    state.setConfirmTarget(null);
    state.setInputEntryId(null);
    state.setAssigneeInput("");
    state.setShowCollaborators(false);
    state.setCollaboratorUserId("");
    state.setRemoveUserId("");
    // 成功后重取当前页，让状态条与入口随服务端裁剪结果更新（03-frontend §1、§6）。
    ctx.refresh();
  } catch (cause) {
    if (!(cause instanceof ApiError)) throw cause;
    const decision = classifyActionError(cause);
    state.setError(decision);
    if (decision.redirect === "login") {
      ctx.router.push(buildLoginHref(ctx.currentPath));
    } else if (decision.redirect === "notFound") {
      notFound();
    } else if (decision.redirect === "conflicts") {
      ctx.router.push(`${ctx.currentPath}/conflicts`);
    } else if (decision.refresh) {
      ctx.refresh();
    }
  } finally {
    state.pendingRef.current = false;
    state.setPendingKey(null);
  }
}

function buildEntryRequest(
  ctx: ActionsContext,
  entry: MrEntry,
): { readonly request: MrRequestSpec } | { readonly error: string } {
  const params: MrEntryRequestParams =
    entry.id === "merge"
      ? {
          slug: ctx.slug,
          mrId: ctx.mrId,
          expectedMainRevisionToken: ctx.mainRevisionToken,
          clientRequestId: resolveMergeRequestId(ctx.state.mergeRequestIdRef),
        }
      : { slug: ctx.slug, mrId: ctx.mrId };
  const request = mrEntryRequest(entry.id, params);
  if (request !== null) return { request };
  return {
    error: entry.id === "merge" ? "缺少主干版本标识，暂时无法合并" : "当前入口缺少必要参数",
  };
}

function handleEntryClick(ctx: ActionsContext, entry: MrEntry): void {
  const state = ctx.state;
  if (state.pendingRef.current) return;
  state.setError(null);
  state.setInputError(null);
  state.setConfirmTarget(null);
  const paramKind = mrEntryParamKind(entry.id);
  if (paramKind === "collaborator_panel") {
    state.setInputEntryId(null);
    state.setShowCollaborators((open) => !open);
    return;
  }
  if (paramKind === "assignee_id") {
    state.setShowCollaborators(false);
    state.setInputEntryId(entry.id);
    return;
  }
  state.setShowCollaborators(false);
  state.setInputEntryId(null);
  const built = buildEntryRequest(ctx, entry);
  if ("error" in built) {
    state.setInputError(built.error);
    return;
  }
  const message = entryConfirmMessage(entry.id, {
    status: ctx.status,
    viewerRelations: ctx.viewerRelations,
  });
  if (message !== null) {
    state.setConfirmTarget({ kind: "entry", entryId: entry.id, message, request: built.request });
    return;
  }
  void runMrRequest(ctx, built.request, entry.id);
}

function handleConfirm(ctx: ActionsContext): void {
  const state = ctx.state;
  const target = state.confirmTarget;
  if (target === null) return;
  if (target.kind === "entry") {
    state.setConfirmTarget(null);
    void runMrRequest(ctx, target.request, target.entryId);
    return;
  }
  const request = removeCollaboratorRequest({
    slug: ctx.slug,
    mrId: ctx.mrId,
    userId: target.userId,
  });
  state.setConfirmTarget(null);
  if (request === null) {
    state.setInputError("请填写要移除的协作者用户 ID");
    return;
  }
  void runMrRequest(ctx, request, `remove-collaborator:${target.userId}`);
}

function handleAssigneeSubmit(ctx: ActionsContext): void {
  const state = ctx.state;
  const entryId = state.inputEntryId;
  if (entryId === null) return;
  const assigneeId = state.assigneeInput.trim();
  if (assigneeId.length === 0) {
    state.setInputError("请填写审稿人的用户 ID");
    return;
  }
  const request = mrEntryRequest(entryId, { slug: ctx.slug, mrId: ctx.mrId, assigneeId });
  if (request === null) {
    state.setInputError("请填写审稿人的用户 ID");
    return;
  }
  state.setInputError(null);
  state.setInputEntryId(null);
  void runMrRequest(ctx, request, entryId);
}

function handleAddCollaborator(ctx: ActionsContext): void {
  const state = ctx.state;
  const userId = state.collaboratorUserId.trim();
  if (userId.length === 0) {
    state.setInputError("请填写协作者的用户 ID");
    return;
  }
  const request = addCollaboratorRequest({ slug: ctx.slug, mrId: ctx.mrId, userId });
  if (request === null) {
    state.setInputError("请填写协作者的用户 ID");
    return;
  }
  state.setInputError(null);
  state.setCollaboratorUserId("");
  void runMrRequest(ctx, request, `add-collaborator:${userId}`);
}

function handleRemoveCollaboratorClick(ctx: ActionsContext): void {
  const state = ctx.state;
  const userId = state.removeUserId.trim();
  if (userId.length === 0) {
    state.setInputError("请填写要移除的协作者用户 ID");
    return;
  }
  state.setError(null);
  state.setInputError(null);
  state.setConfirmTarget({
    kind: "remove-collaborator",
    userId,
    message: CONFIRM_REMOVE_COLLABORATOR,
  });
}

function cancelAssignee(ctx: ActionsContext): void {
  ctx.state.setInputEntryId(null);
  ctx.state.setAssigneeInput("");
  ctx.state.setInputError(null);
}

export function useMrActions(args: MrActionsArgs): MrActionsController {
  const router = useRouter();
  const state = useActionsState();
  const ctx: ActionsContext = {
    slug: args.slug,
    mrId: args.mrId,
    status: args.status,
    viewerRelations: args.viewerRelations,
    mainRevisionToken: args.mainRevisionToken,
    router,
    currentPath: `/projects/${encodeURIComponent(args.slug)}/mrs/${encodeURIComponent(args.mrId)}`,
    state,
    refresh: () => router.refresh(),
  };
  return {
    state,
    pending: state.pendingKey !== null,
    mergeDisabled: args.mainRevisionToken.trim().length === 0,
    onEntryClick: (entry) => handleEntryClick(ctx, entry),
    onConfirm: () => handleConfirm(ctx),
    onAssigneeSubmit: () => handleAssigneeSubmit(ctx),
    onAddCollaborator: () => handleAddCollaborator(ctx),
    onRemoveCollaboratorClick: () => handleRemoveCollaboratorClick(ctx),
    onCancelAssignee: () => cancelAssignee(ctx),
    onCancelConfirm: () => state.setConfirmTarget(null),
  };
}
