"use client";

import type { InputHTMLAttributes } from "react";
import { cx } from "../../shared/ui/cx";

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  id: string;
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
}

const BASE_CLASSES =
  "w-full rounded border bg-surface-container-low px-md py-sm text-body-md text-on-surface backdrop-blur-sm placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50";

export function TextField({ id, label, hint, error, className, ...rest }: TextFieldProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = error === undefined ? (hint === undefined ? undefined : hintId) : errorId;

  return (
    <div className="flex flex-col gap-xs">
      <label htmlFor={id} className="text-label-md text-on-surface-variant">
        {label}
      </label>
      <input
        id={id}
        className={cx(
          BASE_CLASSES,
          error === undefined ? "border-outline-variant" : "border-secondary",
          className,
        )}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy}
        {...rest}
      />
      {error === undefined ? null : (
        <p id={errorId} role="alert" className="text-body-sm text-secondary">
          {error}
        </p>
      )}
      {error === undefined && hint !== undefined ? (
        <p id={hintId} className="text-body-sm text-on-surface-variant">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
