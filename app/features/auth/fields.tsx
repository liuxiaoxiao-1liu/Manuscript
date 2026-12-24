"use client";

import type { InputHTMLAttributes } from "react";
import { cx } from "../../shared/ui/cx";

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  id: string;
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
}

export function TextField({ id, label, hint, error, className, ...rest }: TextFieldProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = error === undefined ? (hint === undefined ? undefined : hintId) : errorId;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label-md font-medium text-on-surface-secondary">
        {label}
      </label>
      <input
        id={id}
        className={cx(
          "glass-input",
          error === undefined ? undefined : "border-secondary",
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
