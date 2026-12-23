"use client";

import { notFound, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { TextField } from "../../features/auth/fields";
import { createProjectRequest } from "../../features/write/requests";
import { useWriteAction } from "../../features/write/use-write-action";
import {
  hasCreateProjectErrors,
  MAX_PROJECT_INTRO_LENGTH,
  MAX_PROJECT_NAME_LENGTH,
  MAX_PROJECT_SLUG_LENGTH,
  validateCreateProject,
  type CreateProjectFieldErrors,
} from "../../features/write/validation";
import {
  FormActions,
  ReadOnlyNotice,
  StatusMessage,
  WriteErrorNotice,
  WRITE_INPUT_CLASSES,
} from "../../features/write/write-ui";
import type { CreateProjectResult } from "../../shared/api/types";
import { buildLoginHref } from "../_lib/page-auth";

const CURRENT_PATH = "/projects/new";

export function CreateProjectForm() {
  const router = useRouter();
  const action = useWriteAction<CreateProjectResult>();
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [intro, setIntro] = useState("");
  const [errors, setErrors] = useState<CreateProjectFieldErrors>({});
  const [readOnly, setReadOnly] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (action.pending) return;
    setNotice(null);
    const fieldErrors = validateCreateProject({ slug, name, intro });
    setErrors(fieldErrors);
    if (hasCreateProjectErrors(fieldErrors)) return;

    const introValue = intro.trim().length === 0 ? undefined : intro;
    const result = await action.run(
      "create-project",
      createProjectRequest({ slug: slug.trim(), name, intro: introValue }),
    );
    if (!result.ok) {
      if (result.decision === null) return;
      if (result.decision.kind === "login") {
        router.push(buildLoginHref(CURRENT_PATH));
      } else if (result.decision.kind === "notFound") {
        notFound();
      } else if (result.decision.kind === "readOnly") {
        setReadOnly(true);
      }
      return;
    }
    setNotice("项目已创建，正在进入项目页…");
    // 以响应里的 slug 为准跳转，不在前端补造 role 或主干标识（03-frontend §5.1）。
    router.push(`/projects/${encodeURIComponent(result.data.slug)}`);
  };

  if (readOnly) {
    return <ReadOnlyNotice>该项目已归档，仅可查看</ReadOnlyNotice>;
  }

  return (
    <form className="flex flex-col gap-md" onSubmit={submit} noValidate>
      <p className="text-body-sm text-on-surface-variant">
        项目标识：{MAX_PROJECT_SLUG_LENGTH} 个字符以内，仅小写字母、数字与连字符，首尾不能是连字符。
        项目名称：{MAX_PROJECT_NAME_LENGTH} 个字符以内且不能全为空白。项目简介可留空，
        {MAX_PROJECT_INTRO_LENGTH} 个字符以内。
      </p>
      <TextField
        id="project-slug"
        label="项目标识（slug）"
        value={slug}
        error={errors.slug}
        disabled={action.pending}
        placeholder="例如 my-essays"
        autoComplete="off"
        onChange={(event) => setSlug(event.target.value)}
      />
      <TextField
        id="project-name"
        label="项目名称"
        value={name}
        error={errors.name}
        disabled={action.pending}
        onChange={(event) => setName(event.target.value)}
      />
      <div className="flex flex-col gap-xs">
        <label htmlFor="project-intro" className="text-label-md text-on-surface-variant">
          项目简介（可选）
        </label>
        <textarea
          id="project-intro"
          className={WRITE_INPUT_CLASSES}
          rows={4}
          value={intro}
          disabled={action.pending}
          aria-invalid={errors.intro === undefined ? undefined : true}
          aria-describedby={errors.intro === undefined ? undefined : "project-intro-error"}
          onChange={(event) => setIntro(event.target.value)}
        />
        {errors.intro === undefined ? null : (
          <p id="project-intro-error" className="text-body-sm text-secondary">
            {errors.intro}
          </p>
        )}
      </div>
      <WriteErrorNotice error={action.error} />
      <StatusMessage message={notice} />
      <FormActions
        pending={action.pending}
        submitLabel="创建项目"
        pendingLabel="创建中…"
        disabled={action.pending}
      />
    </form>
  );
}
