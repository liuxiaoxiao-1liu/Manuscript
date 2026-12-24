"use client";

import type { MrStatus } from "@contracts/enums";

import { entryVariant } from "../../../../features/mr/entry-view";
import type { ViewerRelation } from "../../../../shared/api/types";
import type { MrEntry } from "../../../../shared/mr/actions";
import { Button } from "../../../../shared/ui/button";
import { ActionErrorArea, AssigneeInput, CollaboratorPanel, ConfirmBar } from "./mr-action-inputs";
import { useMrActions, type MrActionsController } from "./use-mr-actions";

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

interface ActionButtonsProps {
  readonly entries: readonly MrEntry[];
  readonly pending: boolean;
  readonly pendingKey: string | null;
  readonly mergeDisabled: boolean;
  readonly onEntryClick: (entry: MrEntry) => void;
}

function ActionButtons({
  entries,
  pending,
  pendingKey,
  mergeDisabled,
  onEntryClick,
}: ActionButtonsProps) {
  return (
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
            onClick={() => onEntryClick(entry)}
          >
            {isPending ? `${entry.label}中…` : entry.label}
          </Button>
        );
      })}
    </div>
  );
}

function ActionPanels({ controller }: { readonly controller: MrActionsController }) {
  const { state, pending } = controller;
  return (
    <>
      {state.inputEntryId === null ? null : (
        <AssigneeInput
          value={state.assigneeInput}
          pending={pending}
          onChange={state.setAssigneeInput}
          onSubmit={controller.onAssigneeSubmit}
          onCancel={controller.onCancelAssignee}
        />
      )}

      {state.showCollaborators ? (
        <CollaboratorPanel
          pending={pending}
          addUserId={state.collaboratorUserId}
          removeUserId={state.removeUserId}
          onAddUserIdChange={state.setCollaboratorUserId}
          onRemoveUserIdChange={state.setRemoveUserId}
          onAdd={controller.onAddCollaborator}
          onRemove={controller.onRemoveCollaboratorClick}
        />
      ) : null}

      {state.confirmTarget === null ? null : (
        <ConfirmBar
          message={state.confirmTarget.message}
          pending={pending}
          onConfirm={controller.onConfirm}
          onCancel={controller.onCancelConfirm}
        />
      )}
    </>
  );
}

export function MrActions({
  slug,
  mrId,
  status,
  viewerRelations,
  mainRevisionToken,
  entries,
}: MrActionsProps) {
  const controller = useMrActions({ slug, mrId, status, viewerRelations, mainRevisionToken });
  const { state, pending } = controller;

  return (
    <div className="space-y-md">
      <ActionButtons
        entries={entries}
        pending={pending}
        pendingKey={state.pendingKey}
        mergeDisabled={controller.mergeDisabled}
        onEntryClick={controller.onEntryClick}
      />

      {pending ? (
        <p role="status" aria-live="polite" className="text-body-sm text-on-surface-variant">
          提交中…
        </p>
      ) : null}

      {controller.mergeDisabled && entries.some((entry) => entry.id === "merge") ? (
        <p className="text-body-sm text-on-surface-variant">缺少主干版本标识，暂时无法合并。</p>
      ) : null}

      <ActionPanels controller={controller} />
      <ActionErrorArea error={state.error} inputError={state.inputError} />
    </div>
  );
}
