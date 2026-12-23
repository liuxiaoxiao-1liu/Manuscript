"use client";

import Link from "next/link";
import { notFound, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { createMrRequest } from "../../../../features/write/requests";
import { useWriteAction } from "../../../../features/write/use-write-action";
import { validateCreateMrBranch } from "../../../../features/write/validation";
import {
  FieldLabel,
  FormActions,
  ReadOnlyNotice,
  StatusMessage,
  WriteErrorNotice,
  WRITE_INPUT_CLASSES,
} from "../../../../features/write/write-ui";
import type { BranchListItem, CreateMrResult } from "../../../../shared/api/types";
import { buildLoginHref } from "../../../_lib/page-auth";

export function NewMrForm({
  slug,
  branches,
  readOnly,
}: {
  readonly slug: string;
  readonly branches: readonly BranchListItem[];
  readonly readOnly: boolean;
}) {
  const router = useRouter();
  const currentPath = `/projects/${encodeURIComponent(slug)}/merge-requests/new`;
  const action = useWriteAction<CreateMrResult>();
  const [branchId, setBranchId] = useState("");
  const [branchError, setBranchError] = useState<string | undefined>(undefined);
  const [locked, setLocked] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const disabled = readOnly || locked;

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (action.pending || disabled) return;
    setNotice(null);
    const error = validateCreateMrBranch(branchId);
    setBranchError(error);
    if (error !== undefined) return;

    const result = await action.run("create-mr", createMrRequest({ slug, branchId }));
    if (!result.ok) {
      if (result.decision === null) return;
      if (result.decision.kind === "login") {
        router.push(buildLoginHref(currentPath));
      } else if (result.decision.kind === "notFound") {
        notFound();
      } else if (result.decision.kind === "readOnly") {
        setLocked(true);
      }
      return;
    }
    setNotice("提交后将生成第 1 轮评审。");
    // 以响应里的 mr_id 为准跳转（03 §5.4）。
    router.push(
      `/projects/${encodeURIComponent(slug)}/mrs/${encodeURIComponent(result.data.mr_id)}`,
    );
  };

  if (disabled) {
    return (
      <div className="space-y-sm">
        <ReadOnlyNotice>该项目已归档，仅可查看</ReadOnlyNotice>
        <WriteErrorNotice error={action.error} />
      </div>
    );
  }

  if (branches.length === 0) {
    return (
      <div className="space-y-sm">
        <ReadOnlyNotice>暂无可选分支，请先创建并提交分支内容</ReadOnlyNotice>
        <p className="text-body-sm text-on-surface-variant">
          <Link
            href={`/projects/${encodeURIComponent(slug)}`}
            className="text-primary underline-offset-4 hover:underline"
          >
            返回项目概览
          </Link>
        </p>
      </div>
    );
  }

  return (
    <form className="flex flex-col gap-md" onSubmit={submit} noValidate>
      <p className="text-body-sm text-on-surface-variant">
        作者仅可为自己的分支发起合并请求；指派审稿人由主编在合并请求详情中执行。
      </p>
      <div className="flex flex-col gap-xs">
        <FieldLabel htmlFor="new-mr-branch">来源分支</FieldLabel>
        <select
          id="new-mr-branch"
          className={WRITE_INPUT_CLASSES}
          value={branchId}
          disabled={action.pending}
          aria-invalid={branchError === undefined ? undefined : true}
          onChange={(event) => setBranchId(event.target.value)}
        >
          <option value="">请选择来源分支</option>
          {branches.map((branch) => (
            <option key={branch.branch_id} value={branch.branch_id}>
              {branch.name}
            </option>
          ))}
        </select>
        {branchError === undefined ? null : (
          <p className="text-body-sm text-secondary">{branchError}</p>
        )}
        <p className="text-body-sm text-on-surface-variant">目标分支：main（主干）</p>
      </div>
      <WriteErrorNotice error={action.error} />
      <StatusMessage message={notice} />
      <FormActions
        pending={action.pending}
        submitLabel="提交评审"
        pendingLabel="提交中…"
        disabled={action.pending}
      />
    </form>
  );
}
