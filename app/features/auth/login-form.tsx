"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError } from "../../shared/api/client";
import { Button } from "../../shared/ui/button";
import { ErrorNotice } from "../../shared/ui/error-notice";
import { loginWithPassword } from "./api";
import { AuthPage } from "./auth-page";
import { TextField } from "./fields";
import {
  isInvalidCredentials,
  isRateLimited,
  loginErrorView,
  type FormErrorView,
} from "./form-error";
import { DEFAULT_AUTH_NEXT, resolveNextPath } from "./next-path";
import { RATE_LIMIT_COOLDOWN_SECONDS, useCooldown } from "./use-cooldown";
import { hasFieldErrors, validateLogin, type FieldErrors } from "./validation";

interface LoginFormState {
  email: string;
  password: string;
  errors: FieldErrors;
  formError: FormErrorView | null;
  submitting: boolean;
  remaining: number;
  nextPath: string;
  setEmail: (value: string) => void;
  setPassword: (value: string) => void;
  submit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}

function useLoginForm(): LoginFormState {
  const router = useRouter();
  const nextPath = resolveNextPath(useSearchParams()?.get("next"));
  const cooldown = useCooldown(RATE_LIMIT_COOLDOWN_SECONDS);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<FormErrorView | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || cooldown.active) return;
    const fieldErrors = validateLogin({ email, password });
    setErrors(fieldErrors);
    setFormError(null);
    if (hasFieldErrors(fieldErrors)) return;

    setSubmitting(true);
    try {
      await loginWithPassword({ email: email.trim(), password });
      router.replace(nextPath);
    } catch (cause) {
      if (!(cause instanceof ApiError)) throw cause;
      setFormError(loginErrorView(cause));
      if (isInvalidCredentials(cause)) setPassword("");
      if (isRateLimited(cause)) cooldown.start();
    } finally {
      setSubmitting(false);
    }
  };

  return {
    email,
    password,
    errors,
    formError,
    submitting,
    remaining: cooldown.remaining,
    nextPath,
    setEmail,
    setPassword,
    submit,
  };
}

const registerHref = (nextPath: string): string =>
  nextPath === DEFAULT_AUTH_NEXT ? "/register" : `/register?next=${encodeURIComponent(nextPath)}`;

const submitLabel = (submitting: boolean, remaining: number): string => {
  if (submitting) return "登录中…";
  if (remaining > 0) return `请稍后再试（${remaining}s）`;
  return "登录";
};

function LoginFields({ form }: { readonly form: LoginFormState }) {
  return (
    <>
      <TextField
        id="login-email"
        label="邮箱"
        type="email"
        autoComplete="email"
        value={form.email}
        error={form.errors.email}
        disabled={form.submitting}
        onChange={(event) => form.setEmail(event.target.value)}
      />
      <TextField
        id="login-password"
        label="密码"
        type="password"
        autoComplete="current-password"
        value={form.password}
        error={form.errors.password}
        disabled={form.submitting}
        onChange={(event) => form.setPassword(event.target.value)}
      />
      {form.formError === null ? null : (
        <ErrorNotice
          code={form.formError.code}
          requestId={form.formError.requestId}
          message={form.formError.message}
        />
      )}
    </>
  );
}

export function LoginForm() {
  const form = useLoginForm();
  const disabled = form.submitting || form.remaining > 0;
  return (
    <AuthPage title="登录" description="登录后可查看你参与的项目与通知">
      <form
        className="flex flex-col gap-md"
        onSubmit={(event) => void form.submit(event)}
        noValidate
      >
        <LoginFields form={form} />
        <Button type="submit" variant="primary" disabled={disabled}>
          {submitLabel(form.submitting, form.remaining)}
        </Button>
        <p className="text-body-sm text-on-surface-variant">
          还没有账号？
          <Link
            href={registerHref(form.nextPath)}
            className="ml-xs text-primary underline-offset-4 hover:underline"
          >
            注册
          </Link>
        </p>
      </form>
    </AuthPage>
  );
}
