"use client";

import { notFound, useRouter } from "next/navigation";
import { useState, type Dispatch, type SetStateAction } from "react";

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
import { useWriteAction, type WriteActionState } from "../../../../features/write/use-write-action";
import type {
  BranchCommitResult,
  BranchDetail,
  BranchParagraph,
} from "../../../../shared/api/types";
import { buildLoginHref } from "../../../_lib/page-auth";

type EditorRouter = ReturnType<typeof useRouter>;

export interface CommitEditorProps {
  readonly slug: string;
  readonly branchId: string;
  readonly initialParagraphs: readonly BranchParagraph[];
  readonly initialWritable: boolean;
}

export interface CommitEditorState {
  readonly drafts: readonly ParagraphDraft[];
  readonly writable: boolean;
  readonly locked: boolean;
  readonly editable: boolean;
  readonly notice: string | null;
  readonly pending: boolean;
  readonly error: WriteErrorDecision | null;
  readonly submit: () => Promise<void>;
  readonly addDraft: () => void;
  readonly removeDraft: (index: number) => void;
  readonly changeDraft: (index: number, content: string) => void;
}

const branchDetailApiPath = (slug: string, branchId: string): string =>
  `${projectApiBase(slug)}/branches/${encodeURIComponent(branchId)}`;

function applyDecision(
  decision: WriteErrorDecision,
  router: EditorRouter,
  currentPath: string,
  setLocked: Dispatch<SetStateAction<boolean>>,
): void {
  if (decision.kind === "login") {
    router.push(buildLoginHref(currentPath));
  } else if (decision.kind === "notFound") {
    notFound();
  } else if (decision.kind === "readOnly") {
    setLocked(true);
  }
}

interface ReloadArgs {
  readonly slug: string;
  readonly branchId: string;
  readonly action: WriteActionState<BranchCommitResult>;
  readonly router: EditorRouter;
  readonly currentPath: string;
  readonly setLocked: Dispatch<SetStateAction<boolean>>;
  readonly setDrafts: Dispatch<SetStateAction<ParagraphDraft[]>>;
  readonly setWritable: Dispatch<SetStateAction<boolean>>;
  readonly setNotice: Dispatch<SetStateAction<string | null>>;
}

async function reloadBranchDetail(args: ReloadArgs): Promise<void> {
  const refreshed = await readResource<BranchDetail>(branchDetailApiPath(args.slug, args.branchId));
  if (refreshed.kind === "failure") {
    applyDecision(
      args.action.reportError(refreshed.error),
      args.router,
      args.currentPath,
      args.setLocked,
    );
    return;
  }
  // 以重新拉取的分支详情为准，不在前端本地合并或改写旧快照（03-frontend §5.1）；
  // 不再额外 router.refresh()，避免提交后重复整页拉取一次。
  args.setDrafts(createParagraphDrafts(refreshed.data.paragraphs));
  args.setWritable(refreshed.data.writable);
  args.setNotice("已提交，分支内容已更新。");
}

interface SubmitArgs {
  readonly slug: string;
  readonly branchId: string;
  readonly drafts: readonly ParagraphDraft[];
  readonly editable: boolean;
  readonly action: WriteActionState<BranchCommitResult>;
  readonly refresh: () => Promise<void>;
  readonly onDecision: (decision: WriteErrorDecision) => void;
}

async function submitCommit(args: SubmitArgs): Promise<void> {
  if (args.action.pending || !args.editable) return;
  const result = await args.action.run(
    "commit-branch",
    commitBranchRequest({
      slug: args.slug,
      branchId: args.branchId,
      paragraphs: toCommitParagraphs(args.drafts),
    }),
  );
  if (!result.ok) {
    if (result.decision !== null) args.onDecision(result.decision);
    return;
  }
  await args.refresh();
}

interface EditorFields {
  readonly slug: string;
  readonly branchId: string;
  readonly action: WriteActionState<BranchCommitResult>;
  readonly router: EditorRouter;
  readonly currentPath: string;
  readonly drafts: readonly ParagraphDraft[];
  readonly editable: boolean;
  readonly setLocked: Dispatch<SetStateAction<boolean>>;
  readonly setDrafts: Dispatch<SetStateAction<ParagraphDraft[]>>;
  readonly setWritable: Dispatch<SetStateAction<boolean>>;
  readonly setNotice: Dispatch<SetStateAction<string | null>>;
}

function createSubmitHandler(fields: EditorFields): () => Promise<void> {
  return async () => {
    if (fields.action.pending || !fields.editable) return;
    fields.setNotice(null);
    await submitCommit({
      slug: fields.slug,
      branchId: fields.branchId,
      drafts: fields.drafts,
      editable: fields.editable,
      action: fields.action,
      refresh: () =>
        reloadBranchDetail({
          slug: fields.slug,
          branchId: fields.branchId,
          action: fields.action,
          router: fields.router,
          currentPath: fields.currentPath,
          setLocked: fields.setLocked,
          setDrafts: fields.setDrafts,
          setWritable: fields.setWritable,
          setNotice: fields.setNotice,
        }),
      onDecision: (decision) =>
        applyDecision(decision, fields.router, fields.currentPath, fields.setLocked),
    });
  };
}

export function useCommitEditor({
  slug,
  branchId,
  initialParagraphs,
  initialWritable,
}: CommitEditorProps): CommitEditorState {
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
  const submit = createSubmitHandler({
    slug,
    branchId,
    action,
    router,
    currentPath,
    drafts,
    editable,
    setLocked,
    setDrafts,
    setWritable,
    setNotice,
  });

  return {
    drafts,
    writable,
    locked,
    editable,
    notice,
    pending: action.pending,
    error: action.error,
    submit,
    addDraft: () => setDrafts((current) => addParagraphDraft(current)),
    removeDraft: (index: number) => setDrafts((current) => removeParagraphDraft(current, index)),
    changeDraft: (index: number, content: string) =>
      setDrafts((current) => editParagraphDraft(current, index, content)),
  };
}
