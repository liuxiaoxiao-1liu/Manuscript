"use client";

import {
  FieldLabel,
  ReadOnlyNotice,
  StatusMessage,
  WriteErrorNotice,
  WRITE_INPUT_CLASSES,
} from "../../../../features/write/write-ui";
import { EmptyBlock } from "../../../../features/ui/blocks";
import type { WriteErrorDecision } from "../../../../features/write/error-routing";
import type { ParagraphDraft } from "../../../../features/write/paragraphs";
import { Button } from "../../../../shared/ui/button";
import { useCommitEditor, type CommitEditorProps } from "./use-commit-editor";

function ReadOnlyParagraphs({ drafts }: { readonly drafts: readonly ParagraphDraft[] }) {
  if (drafts.length === 0) {
    return <EmptyBlock message="该分支暂无段落" />;
  }
  return (
    <ol className="space-y-sm">
      {drafts.map((draft) => (
        <li
          key={draft.key}
          className="glass-inset rounded-xl px-4 py-3 font-serif text-manuscript-body text-on-surface"
        >
          {draft.content}
        </li>
      ))}
    </ol>
  );
}

function ReadOnlyEditor({
  drafts,
  error,
}: {
  readonly drafts: readonly ParagraphDraft[];
  readonly error: WriteErrorDecision | null;
}) {
  return (
    <div className="space-y-sm">
      <ReadOnlyNotice>当前为只读，无法编辑分支内容。</ReadOnlyNotice>
      <ReadOnlyParagraphs drafts={drafts} />
      <WriteErrorNotice error={error} />
    </div>
  );
}

interface DraftListProps {
  readonly drafts: readonly ParagraphDraft[];
  readonly pending: boolean;
  readonly locked: boolean;
  readonly onChange: (index: number, content: string) => void;
  readonly onRemove: (index: number) => void;
}

function DraftList({ drafts, pending, locked, onChange, onRemove }: DraftListProps) {
  if (drafts.length === 0) {
    return <EmptyBlock message="该分支暂无段落，可新增段落后提交" />;
  }
  return (
    <ol className="space-y-3">
      {drafts.map((draft, index) => {
        const fieldId = `paragraph-${draft.key.replaceAll(":", "-")}`;
        return (
          <li
            key={draft.key}
            id={draft.paragraph_id === null ? undefined : `paragraph-${draft.paragraph_id}`}
            className="flex flex-col gap-2 rounded-xl border border-outline-variant bg-white/[0.04] p-4"
          >
            <FieldLabel htmlFor={fieldId}>
              段落 {index + 1}
              {draft.paragraph_id === null ? "（新段落）" : ""}
            </FieldLabel>
            <textarea
              id={fieldId}
              className={WRITE_INPUT_CLASSES}
              rows={4}
              value={draft.content}
              disabled={pending || locked}
              onChange={(event) => onChange(index, event.target.value)}
            />
            <Button
              variant="danger"
              size="sm"
              className="self-start"
              disabled={pending || locked}
              onClick={() => onRemove(index)}
            >
              删除段落
            </Button>
          </li>
        );
      })}
    </ol>
  );
}

function DraftToolbar({
  pending,
  locked,
  onAdd,
  onSubmit,
}: {
  readonly pending: boolean;
  readonly locked: boolean;
  readonly onAdd: () => void;
  readonly onSubmit: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-sm">
      <Button variant="secondary" size="sm" disabled={pending || locked} onClick={onAdd}>
        新增段落
      </Button>
      <Button variant="primary" size="sm" disabled={pending || locked} onClick={onSubmit}>
        {pending ? "提交中…" : "提交内容"}
      </Button>
    </div>
  );
}

export function CommitEditor(props: CommitEditorProps) {
  const editor = useCommitEditor(props);

  if (!editor.writable) {
    return <ReadOnlyEditor drafts={editor.drafts} error={editor.error} />;
  }

  return (
    <div className="space-y-4">
      {editor.locked ? <ReadOnlyNotice>该项目已归档，仅可查看</ReadOnlyNotice> : null}
      <DraftList
        drafts={editor.drafts}
        pending={editor.pending}
        locked={editor.locked}
        onChange={editor.changeDraft}
        onRemove={editor.removeDraft}
      />
      <DraftToolbar
        pending={editor.pending}
        locked={editor.locked}
        onAdd={editor.addDraft}
        onSubmit={() => void editor.submit()}
      />
      <p className="text-body-sm text-on-surface-variant">
        提交将保存当前全部段落，数组顺序即段落顺序；删除的段落会保留为墓碑记录。
      </p>
      <StatusMessage message={editor.notice} />
      <WriteErrorNotice error={editor.error} />
    </div>
  );
}
