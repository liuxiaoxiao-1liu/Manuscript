"use client";

import { notFound, useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

import {
  commentDraftError,
  createCommentRequest,
  type CommentDraft,
} from "../../../../../features/comments/model";
import { sendCommentWrite } from "../../../../../features/comments/write";
import {
  classifyWriteError,
  type WriteErrorDecision,
} from "../../../../../features/write/error-routing";
import {
  FormFieldError,
  WriteErrorNotice,
  WRITE_INPUT_CLASSES,
} from "../../../../../features/write/write-ui";
import { ApiError } from "../../../../../shared/api/client";
import type { CommentEntry } from "../../../../../shared/api/types";
import { Button } from "../../../../../shared/ui/button";
import { buildLoginHref } from "../../../../_lib/page-auth";

export interface CommentFormProps {
  readonly slug: string;
  readonly mrId: string;
  readonly onCreated: () => void;
}

interface CommentSubmitDeps {
  readonly slug: string;
  readonly mrId: string;
  readonly draft: CommentDraft;
  readonly router: ReturnType<typeof useRouter>;
  readonly onCreated: () => void;
  readonly setValidationError: (error: string | null) => void;
  readonly setError: (error: WriteErrorDecision | null) => void;
  readonly onClear: () => void;
  readonly setPending: (pending: boolean) => void;
}

async function submitComment(deps: CommentSubmitDeps): Promise<void> {
  const invalid = commentDraftError(deps.draft);
  if (invalid !== null) {
    deps.setValidationError(invalid);
    return;
  }
  const request = createCommentRequest(deps.slug, deps.mrId, deps.draft);
  if (request === null) {
    deps.setValidationError("请填写评论正文");
    return;
  }
  deps.setPending(true);
  try {
    await sendCommentWrite<CommentEntry>(request);
    deps.onClear();
    deps.onCreated();
  } catch (cause) {
    if (!(cause instanceof ApiError)) throw cause;
    const decision = classifyWriteError(cause);
    if (decision.kind === "login") {
      const path = `/projects/${encodeURIComponent(deps.slug)}/mrs/${encodeURIComponent(deps.mrId)}`;
      deps.router.push(buildLoginHref(path));
    } else if (decision.kind === "notFound") {
      notFound();
    } else {
      deps.setError(decision);
    }
  } finally {
    deps.setPending(false);
  }
}

function CommentBodyField({
  body,
  pending,
  validationError,
  onChange,
}: {
  readonly body: string;
  readonly pending: boolean;
  readonly validationError: string | null;
  readonly onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="comment-body" className="text-[12px] font-medium text-on-surface-secondary">
        评论正文
      </label>
      <textarea
        id="comment-body"
        className={WRITE_INPUT_CLASSES}
        rows={4}
        value={body}
        disabled={pending}
        aria-invalid={validationError === null ? undefined : true}
        aria-describedby={validationError === null ? undefined : "comment-body-error"}
        onChange={(event) => onChange(event.target.value)}
      />
      <FormFieldError id="comment-body-error" message={validationError ?? undefined} />
    </div>
  );
}

function CommentMetaFields({
  paragraphId,
  threadId,
  pending,
  onParagraphChange,
  onThreadChange,
}: {
  readonly paragraphId: string;
  readonly threadId: string;
  readonly pending: boolean;
  readonly onParagraphChange: (value: string) => void;
  readonly onThreadChange: (value: string) => void;
}) {
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="comment-paragraph-id"
          className="text-[12px] font-medium text-on-surface-secondary"
        >
          段落 ID（可选）
        </label>
        <input
          id="comment-paragraph-id"
          className={WRITE_INPUT_CLASSES}
          value={paragraphId}
          disabled={pending}
          onChange={(event) => onParagraphChange(event.target.value)}
        />
        <p className="text-body-sm text-on-surface-variant">
          填写段落 ID 为行内评论；不填为合并请求级评论。
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="comment-thread-id"
          className="text-[12px] font-medium text-on-surface-secondary"
        >
          讨论串 ID（可选）
        </label>
        <input
          id="comment-thread-id"
          className={WRITE_INPUT_CLASSES}
          value={threadId}
          disabled={pending}
          onChange={(event) => onThreadChange(event.target.value)}
        />
        <p className="text-body-sm text-on-surface-variant">
          回复已有讨论串时填写，需同时填写段落 ID。
        </p>
      </div>
    </>
  );
}

function CommentFields({
  body,
  paragraphId,
  threadId,
  pending,
  validationError,
  error,
  onBodyChange,
  onParagraphChange,
  onThreadChange,
  onSubmit,
}: {
  readonly body: string;
  readonly paragraphId: string;
  readonly threadId: string;
  readonly pending: boolean;
  readonly validationError: string | null;
  readonly error: WriteErrorDecision | null;
  readonly onBodyChange: (value: string) => void;
  readonly onParagraphChange: (value: string) => void;
  readonly onThreadChange: (value: string) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
      <CommentBodyField
        body={body}
        pending={pending}
        validationError={validationError}
        onChange={onBodyChange}
      />
      <CommentMetaFields
        paragraphId={paragraphId}
        threadId={threadId}
        pending={pending}
        onParagraphChange={onParagraphChange}
        onThreadChange={onThreadChange}
      />
      <WriteErrorNotice error={error} />
      <div>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "提交中…" : "发表评论"}
        </Button>
      </div>
    </form>
  );
}

export function CommentForm({ slug, mrId, onCreated }: CommentFormProps) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [paragraphId, setParagraphId] = useState("");
  const [threadId, setThreadId] = useState("");
  const [pending, setPending] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [error, setError] = useState<WriteErrorDecision | null>(null);
  const pendingRef = useRef(false);
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (pendingRef.current) return;
    setValidationError(null);
    setError(null);
    pendingRef.current = true;
    try {
      await submitComment({
        slug,
        mrId,
        draft: { body, paragraphId, threadId },
        router,
        onCreated,
        setValidationError,
        setError,
        onClear: () => {
          setBody("");
          setParagraphId("");
          setThreadId("");
        },
        setPending,
      });
    } finally {
      pendingRef.current = false;
    }
  };
  return (
    <CommentFields
      body={body}
      paragraphId={paragraphId}
      threadId={threadId}
      pending={pending}
      validationError={validationError}
      error={error}
      onBodyChange={setBody}
      onParagraphChange={setParagraphId}
      onThreadChange={setThreadId}
      onSubmit={(event) => void submit(event)}
    />
  );
}
