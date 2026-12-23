"use client";

import { notFound, useRouter } from "next/navigation";
import { useState } from "react";

import { readResource } from "../../../../features/http/read-client";
import type { WriteErrorDecision } from "../../../../features/write/error-routing";
import {
  addParagraphDraft,
  createParagraphDrafts,
  editParagraphDraft,
  removeParagraphDraft,
  toCommitParagraphs,
  type ParagraphDraft,
} from "../../../../features/write/paragraphs";
import {
  commitBranchRequest,
  projectApiBase,
  projectPath,
} from "../../../../features/write/requests";
import { useWriteAction } from "../../../../features/write/use-write-action";
import {
  FieldLabel,
  ReadOnlyNotice,
  StatusMessage,
  WriteErrorNotice,
  WRITE_INPUT_CLASSES,
} from "../../../../features/write/write-ui";
import { EmptyBlock } from "../../../../features/ui/blocks";
import type {
  BranchCommitResult,
  BranchDetail,
  BranchParagraph,
} from "../../../../shared/api/types";
import { Button } from "../../../../shared/ui/button";
import { buildLoginHref } from "../../../_lib/page-auth";

const branchDetailApiPath = (slug: string, branchId: string): string =>
  `${projectApiBase(slug)}/branches/${encodeURIComponent(branchId)}`;

export function CommitEditor({
  slug,
  branchId,
  initialParagraphs,
  initialWritable,
}: {
  readonly slug: string;
  readonly branchId: string;
  readonly initialParagraphs: readonly BranchParagraph[];
  readonly initialWritable: boolean;
}) {
  const router = useRouter();
  const action = useWriteAction<BranchCommitResult>();
  const [drafts, setDrafts] = useState<ParagraphDraft[]>(() =>
    createParagraphDrafts(initialParagraphs),
  );
  const [writable, setWritable] = useState(initialWritable);
  const [locked, setLocked] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const currentPath = `${projectPath(slug)}/branches/${encodeURIComponent(branchId)}`;

  const editable = writable && !locked;

  const handleDecision = (decision: WriteErrorDecision): void => {
    if (decision.kind === "login") {
      router.push(buildLoginHref(currentPath));
    } else if (decision.kind === "notFound") {
      notFound();
    } else if (decision.kind === "readOnly") {
      setLocked(true);
    }
  };

  const reloadBranchDetail = async (): Promise<void> => {
    const refreshed = await readResource<BranchDetail>(branchDetailApiPath(slug, branchId));
    if (refreshed.kind === "failure") {
      handleDecision(action.reportError(refreshed.error));
      return;
    }
    // 以重新拉取的分支详情为准，不在前端本地合并或改写旧快照（03-frontend §5.1）。
    setDrafts(createParagraphDrafts(refreshed.data.paragraphs));
    setWritable(refreshed.data.writable);
    setNotice("已提交，分支内容已更新。");
    router.refresh();
  };

  const submit = async (): Promise<void> => {
    if (action.pending || !editable) return;
    setNotice(null);
    const result = await action.run(
      "commit-branch",
      commitBranchRequest({
        slug,
        branchId,
        paragraphs: toCommitParagraphs(drafts),
      }),
    );
    if (!result.ok) {
      if (result.decision === null) return;
      handleDecision(result.decision);
      return;
    }
    await reloadBranchDetail();
  };

  if (!writable) {
    return (
      <div className="space-y-sm">
        <ReadOnlyNotice>当前为只读，无法编辑分支内容。</ReadOnlyNotice>
        {drafts.length === 0 ? (
          <EmptyBlock message="该分支暂无段落" />
        ) : (
          <ol className="space-y-sm">
            {drafts.map((draft, index) => (
              <li
                key={draft.paragraph_id ?? `readonly-${index}`}
                className="rounded border border-outline-variant bg-surface-container-lowest p-md font-serif text-manuscript-body text-on-surface backdrop-blur-sm"
              >
                {draft.content}
              </li>
            ))}
          </ol>
        )}
        <WriteErrorNotice error={action.error} />
      </div>
    );
  }

  return (
    <div className="space-y-md">
      {locked ? <ReadOnlyNotice>该项目已归档，仅可查看</ReadOnlyNotice> : null}
      {drafts.length === 0 ? (
        <EmptyBlock message="该分支暂无段落，可新增段落后提交" />
      ) : (
        <ol className="space-y-md">
          {drafts.map((draft, index) => {
            const fieldId = `paragraph-${index}`;
            return (
              <li
                key={draft.paragraph_id ?? `new-${index}`}
                className="space-y-sm rounded border border-outline-variant p-md"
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
                  disabled={action.pending || locked}
                  onChange={(event) => {
                    const next = event.target.value;
                    setDrafts((current) => editParagraphDraft(current, index, next));
                  }}
                />
                <Button
                  variant="danger"
                  size="sm"
                  disabled={action.pending || locked}
                  onClick={() => setDrafts((current) => removeParagraphDraft(current, index))}
                >
                  删除段落
                </Button>
              </li>
            );
          })}
        </ol>
      )}
      <div className="flex flex-wrap gap-sm">
        <Button
          variant="secondary"
          size="sm"
          disabled={action.pending || locked}
          onClick={() => setDrafts((current) => addParagraphDraft(current))}
        >
          新增段落
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={action.pending || locked}
          onClick={() => void submit()}
        >
          {action.pending ? "提交中…" : "提交内容"}
        </Button>
      </div>
      <p className="text-body-sm text-on-surface-variant">
        提交将保存当前全部段落，数组顺序即段落顺序；删除的段落会保留为墓碑记录。
      </p>
      <StatusMessage message={notice} />
      <WriteErrorNotice error={action.error} />
    </div>
  );
}
