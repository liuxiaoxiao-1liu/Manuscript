"use client";

import { notFound, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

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

/** 发表评论：正文必填，可选段落 ID（行内评论）与讨论串 ID（回复已有讨论串）。 */
export function CommentForm({ slug, mrId, onCreated }: CommentFormProps) {
  const router = useRouter();
  const currentPath = `/projects/${encodeURIComponent(slug)}/mrs/${encodeURIComponent(mrId)}`;
  const [body, setBody] = useState("");
  const [paragraphId, setParagraphId] = useState("");
  const [threadId, setThreadId] = useState("");
  const [pending, setPending] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [error, setError] = useState<WriteErrorDecision | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (pending) return;
    setValidationError(null);
    setError(null);
    const draft: CommentDraft = { body, paragraphId, threadId };
    const invalid = commentDraftError(draft);
    if (invalid !== null) {
      setValidationError(invalid);
      return;
    }
    const request = createCommentRequest(slug, mrId, draft);
    if (request === null) {
      setValidationError("请填写评论正文");
      return;
    }
    setPending(true);
    try {
      await sendCommentWrite<CommentEntry>(request);
      setBody("");
      setParagraphId("");
      setThreadId("");
      onCreated();
    } catch (cause) {
      if (!(cause instanceof ApiError)) throw cause;
      const decision = classifyWriteError(cause);
      if (decision.kind === "login") {
        router.push(buildLoginHref(currentPath));
      } else if (decision.kind === "notFound") {
        notFound();
      } else {
        setError(decision);
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <form className="flex flex-col gap-sm" onSubmit={submit} noValidate>
      <div className="flex flex-col gap-xs">
        <label htmlFor="comment-body" className="text-label-md text-on-surface-variant">
          评论正文
        </label>
        <textarea
          id="comment-body"
          className={WRITE_INPUT_CLASSES}
          rows={4}
          value={body}
          disabled={pending}
          onChange={(event) => setBody(event.target.value)}
        />
        <FormFieldError id="comment-body-error" message={validationError ?? undefined} />
      </div>
      <div className="flex flex-col gap-xs">
        <label htmlFor="comment-paragraph-id" className="text-label-md text-on-surface-variant">
          段落 ID（可选）
        </label>
        <input
          id="comment-paragraph-id"
          className={WRITE_INPUT_CLASSES}
          value={paragraphId}
          disabled={pending}
          onChange={(event) => setParagraphId(event.target.value)}
        />
        <p className="text-body-sm text-on-surface-variant">
          填写段落 ID 为行内评论；不填为合并请求级评论。
        </p>
      </div>
      <div className="flex flex-col gap-xs">
        <label htmlFor="comment-thread-id" className="text-label-md text-on-surface-variant">
          讨论串 ID（可选）
        </label>
        <input
          id="comment-thread-id"
          className={WRITE_INPUT_CLASSES}
          value={threadId}
          disabled={pending}
          onChange={(event) => setThreadId(event.target.value)}
        />
        <p className="text-body-sm text-on-surface-variant">
          回复已有讨论串时填写，需同时填写段落 ID。
        </p>
      </div>
      <WriteErrorNotice error={error} />
      <div>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "提交中…" : "发表评论"}
        </Button>
      </div>
    </form>
  );
}
