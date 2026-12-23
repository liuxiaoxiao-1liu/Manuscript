"use client";

import { notFound, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { TextField } from "../../../features/auth/fields";
import { updateProjectRequest } from "../../../features/write/requests";
import { useWriteAction } from "../../../features/write/use-write-action";
import {
  hasUpdateProjectErrors,
  MAX_PROJECT_INTRO_LENGTH,
  validateUpdateProject,
  type UpdateProjectFieldErrors,
} from "../../../features/write/validation";
import {
  FieldLabel,
  FormActions,
  ReadOnlyNotice,
  StatusMessage,
  WriteErrorNotice,
  WRITE_INPUT_CLASSES,
} from "../../../features/write/write-ui";
import type { ProjectOverview } from "../../../shared/api/types";
import { buildLoginHref } from "../../_lib/page-auth";

export function ProjectSettingsForm({
  slug,
  initialName,
  initialIntro,
  readOnly,
}: {
  readonly slug: string;
  readonly initialName: string;
  readonly initialIntro: string | null;
  readonly readOnly: boolean;
}) {
  const router = useRouter();
  const currentPath = `/projects/${encodeURIComponent(slug)}/settings`;
  const action = useWriteAction<ProjectOverview>();
  const [name, setName] = useState(initialName);
  const [intro, setIntro] = useState(initialIntro ?? "");
  const [errors, setErrors] = useState<UpdateProjectFieldErrors>({});
  const [locked, setLocked] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const disabled = readOnly || locked;

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (action.pending || disabled) return;
    setNotice(null);
    const fieldErrors = validateUpdateProject({ name, intro });
    setErrors(fieldErrors);
    if (hasUpdateProjectErrors(fieldErrors)) return;

    const introValue = intro.trim().length === 0 ? null : intro;
    const result = await action.run(
      "update-project",
      updateProjectRequest({ slug, name: name.trim(), intro: introValue }),
    );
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
    setName(result.data.name);
    setIntro(result.data.intro ?? "");
    setNotice("项目信息已保存。");
    // 以响应 ProjectOverview 为准刷新展示（03 §5.4）。
    router.refresh();
  };

  if (disabled) {
    return (
      <div className="space-y-sm">
        <ReadOnlyNotice>该项目已归档，仅可查看</ReadOnlyNotice>
        <WriteErrorNotice error={action.error} />
      </div>
    );
  }

  return (
    <form className="flex flex-col gap-md" onSubmit={submit} noValidate>
      <TextField
        id="settings-name"
        label="项目名称"
        value={name}
        error={errors.name}
        disabled={action.pending}
        autoComplete="off"
        onChange={(event) => setName(event.target.value)}
      />
      <div className="flex flex-col gap-xs">
        <FieldLabel htmlFor="settings-slug">项目 slug</FieldLabel>
        <input id="settings-slug" className={WRITE_INPUT_CLASSES} value={slug} readOnly disabled />
        <p className="text-body-sm text-on-surface-variant">不可修改</p>
      </div>
      <div className="flex flex-col gap-xs">
        <FieldLabel htmlFor="settings-intro">项目简介</FieldLabel>
        <textarea
          id="settings-intro"
          className={WRITE_INPUT_CLASSES}
          rows={4}
          value={intro}
          disabled={action.pending}
          aria-invalid={errors.intro === undefined ? undefined : true}
          onChange={(event) => setIntro(event.target.value)}
        />
        <p className="text-body-sm text-on-surface-variant">
          {intro.length} / {MAX_PROJECT_INTRO_LENGTH}
          {errors.intro === undefined ? null : (
            <span className="ml-sm text-secondary">{errors.intro}</span>
          )}
        </p>
      </div>
      <WriteErrorNotice error={action.error} />
      <StatusMessage message={notice} />
      <FormActions
        pending={action.pending}
        submitLabel="保存更改"
        pendingLabel="保存中…"
        disabled={action.pending}
        onCancel={() => {
          setName(initialName);
          setIntro(initialIntro ?? "");
          setErrors({});
          setNotice(null);
          action.clearError();
        }}
      />
    </form>
  );
}
