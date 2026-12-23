"use client";

import type { MrStatus } from "@contracts/enums";
import { notFound, useRouter } from "next/navigation";
import { useState } from "react";

import { csrfTokenStore } from "../../../../features/auth/api";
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
import { entryVariant } from "../../../../features/mr/entry-view";
import { ApiError, apiFetch } from "../../../../shared/api/client";
import type { ViewerRelation } from "../../../../shared/api/types";
import type { MrEntry, MrEntryId } from "../../../../shared/mr/actions";
import { Button } from "../../../../shared/ui/button";
import { buildLoginHref } from "../../../_lib/page-auth";
import { ActionErrorArea, AssigneeInput, CollaboratorPanel, ConfirmBar } from "./mr-action-inputs";

type ConfirmTarget =
  | {
      readonly kind: "entry";
      readonly entryId: MrEntryId;
      readonly message: string;
      readonly request: MrRequestSpec;
    }
  | { readonly kind: "remove-collaborator"; readonly userId: string; readonly message: string };

export interface MrActionsProps {
  readonly slug: string;
  readonly mrId: string;
  readonly status: MrStatus;
  /** 03 §3：当前用户在该 MR 上的全部关系，用于叠加身份下的入口与二次确认判定。 */
  readonly viewerRelations: readonly ViewerRelation[];
  /** 01 §7 / 03 §2：合并乐观锁 token 直接取 MR 详情 DTO 的 main_revision_token。 */
  readonly mainRevisionToken: string;
  readonly entries: readonly MrEntry[];
}

export function MrActions({
  slug,
  mrId,
  status,
  viewerRelations,
  mainRevisionToken,
  entries,
}: MrActionsProps) {
  const router = useRouter();
  const currentPath = `/projects/${encodeURIComponent(slug)}/mrs/${encodeURIComponent(mrId)}`;
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [error, setError] = useState<ActionErrorDecision | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null);
  const [inputEntryId, setInputEntryId] = useState<MrEntryId | null>(null);
  const [assigneeInput, setAssigneeInput] = useState("");
  const [showCollaborators, setShowCollaborators] = useState(false);
  const [collaboratorUserId, setCollaboratorUserId] = useState("");
  const [removeUserId, setRemoveUserId] = useState("");

  const pending = pendingKey !== null;
  const mergeDisabled = mainRevisionToken.trim().length === 0;

  const runRequest = async (request: MrRequestSpec, key: string): Promise<void> => {
    if (pendingKey !== null) return;
    setPendingKey(key);
    setError(null);
    setInputError(null);
    try {
      await apiFetch<void>(
        request.path,
        {
          method: request.method,
          ...(request.body === null ? {} : { body: JSON.stringify(request.body) }),
        },
        // 写请求必须带与会话绑定的 CSRF 令牌（03-frontend §11、07 §14）；复用 auth 模块的 store。
        { csrfTokenStore },
      );
      setConfirmTarget(null);
      setInputEntryId(null);
      setAssigneeInput("");
      setShowCollaborators(false);
      setCollaboratorUserId("");
      setRemoveUserId("");
      // 成功后重取当前页，让状态条与入口随服务端裁剪结果更新（03-frontend §1、§6）。
      router.refresh();
    } catch (cause) {
      if (!(cause instanceof ApiError)) throw cause;
      const decision = classifyActionError(cause);
      setError(decision);
      if (decision.redirect === "login") {
        router.push(buildLoginHref(currentPath));
      } else if (decision.redirect === "notFound") {
        notFound();
      } else if (decision.redirect === "conflicts") {
        router.push(`${currentPath}/conflicts`);
      } else if (decision.refresh) {
        router.refresh();
      }
    } finally {
      setPendingKey(null);
    }
  };

  const handleEntryClick = (entry: MrEntry): void => {
    if (pendingKey !== null) return;
    setError(null);
    setInputError(null);
    setConfirmTarget(null);
    const paramKind = mrEntryParamKind(entry.id);
    if (paramKind === "collaborator_panel") {
      setInputEntryId(null);
      setShowCollaborators((open) => !open);
      return;
    }
    if (paramKind === "assignee_id") {
      setShowCollaborators(false);
      setInputEntryId(entry.id);
      return;
    }
    setShowCollaborators(false);
    setInputEntryId(null);
    const params: MrEntryRequestParams =
      entry.id === "merge"
        ? {
            slug,
            mrId,
            expectedMainRevisionToken: mainRevisionToken,
            clientRequestId: createClientRequestId(),
          }
        : { slug, mrId };
    const request = mrEntryRequest(entry.id, params);
    if (request === null) {
      setInputError(
        entry.id === "merge" ? "缺少主干版本标识，暂时无法合并" : "当前入口缺少必要参数",
      );
      return;
    }
    const message = entryConfirmMessage(entry.id, {
      status,
      viewerRelations,
    });
    if (message !== null) {
      setConfirmTarget({ kind: "entry", entryId: entry.id, message, request });
      return;
    }
    void runRequest(request, entry.id);
  };

  const handleConfirm = (): void => {
    if (confirmTarget === null) return;
    if (confirmTarget.kind === "entry") {
      setConfirmTarget(null);
      void runRequest(confirmTarget.request, confirmTarget.entryId);
      return;
    }
    const request = removeCollaboratorRequest({ slug, mrId, userId: confirmTarget.userId });
    setConfirmTarget(null);
    if (request === null) {
      setInputError("请填写要移除的协作者用户 ID");
      return;
    }
    void runRequest(request, `remove-collaborator:${confirmTarget.userId}`);
  };

  const handleAssigneeSubmit = (): void => {
    if (inputEntryId === null) return;
    const assigneeId = assigneeInput.trim();
    if (assigneeId.length === 0) {
      setInputError("请填写审稿人的用户 ID");
      return;
    }
    const request = mrEntryRequest(inputEntryId, { slug, mrId, assigneeId });
    if (request === null) {
      setInputError("请填写审稿人的用户 ID");
      return;
    }
    setInputError(null);
    setInputEntryId(null);
    void runRequest(request, inputEntryId);
  };

  const handleAddCollaborator = (): void => {
    const userId = collaboratorUserId.trim();
    if (userId.length === 0) {
      setInputError("请填写协作者的用户 ID");
      return;
    }
    const request = addCollaboratorRequest({ slug, mrId, userId });
    if (request === null) {
      setInputError("请填写协作者的用户 ID");
      return;
    }
    setInputError(null);
    setCollaboratorUserId("");
    void runRequest(request, `add-collaborator:${userId}`);
  };

  const handleRemoveCollaboratorClick = (): void => {
    const userId = removeUserId.trim();
    if (userId.length === 0) {
      setInputError("请填写要移除的协作者用户 ID");
      return;
    }
    setError(null);
    setInputError(null);
    setConfirmTarget({
      kind: "remove-collaborator",
      userId,
      message: CONFIRM_REMOVE_COLLABORATOR,
    });
  };

  return (
    <div className="space-y-md">
      <div className="flex flex-wrap items-center gap-sm">
        {entries.map((entry) => {
          const isPending = pendingKey === entry.id;
          const disabled = pending || (entry.id === "merge" && mergeDisabled);
          return (
            <Button
              key={entry.id}
              variant={entryVariant(entry.tone)}
              size="sm"
              disabled={disabled}
              aria-busy={isPending ? true : undefined}
              onClick={() => handleEntryClick(entry)}
            >
              {isPending ? `${entry.label}中…` : entry.label}
            </Button>
          );
        })}
      </div>

      {pending ? (
        <p role="status" aria-live="polite" className="text-body-sm text-on-surface-variant">
          提交中…
        </p>
      ) : null}

      {mergeDisabled && entries.some((entry) => entry.id === "merge") ? (
        <p className="text-body-sm text-on-surface-variant">缺少主干版本标识，暂时无法合并。</p>
      ) : null}

      {inputEntryId === null ? null : (
        <AssigneeInput
          value={assigneeInput}
          pending={pending}
          onChange={setAssigneeInput}
          onSubmit={handleAssigneeSubmit}
          onCancel={() => {
            setInputEntryId(null);
            setAssigneeInput("");
            setInputError(null);
          }}
        />
      )}

      {showCollaborators ? (
        <CollaboratorPanel
          pending={pending}
          addUserId={collaboratorUserId}
          removeUserId={removeUserId}
          onAddUserIdChange={setCollaboratorUserId}
          onRemoveUserIdChange={setRemoveUserId}
          onAdd={handleAddCollaborator}
          onRemove={handleRemoveCollaboratorClick}
        />
      ) : null}

      {confirmTarget === null ? null : (
        <ConfirmBar
          message={confirmTarget.message}
          pending={pending}
          onConfirm={handleConfirm}
          onCancel={() => setConfirmTarget(null)}
        />
      )}

      <ActionErrorArea error={error} inputError={inputError} />
    </div>
  );
}
