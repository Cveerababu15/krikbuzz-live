import { useId, useState } from 'react';
import { cx } from '../lib/cx.js';
import { EyeIcon, EyeOffIcon } from './icons/index.jsx';

const INPUT_CLASSES =
  'block w-full min-w-0 rounded-md border bg-surface px-3 min-h-11 text-[0.9375rem] text-ink placeholder:text-muted ' +
  'transition-colors focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand';

export function TextField({ label, hint, error, id, className, type = 'text', ref, ...inputProps }) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const [revealed, setRevealed] = useState(false);
  const isPassword = type === 'password';

  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={inputId} className="text-sm font-semibold text-ink-2">
        {label}
      </label>
      <div className="relative">
        <input
          id={inputId}
          ref={ref}
          type={isPassword && revealed ? 'text' : type}
          aria-invalid={error ? true : undefined}
          aria-describedby={[errorId, hintId].filter(Boolean).join(' ') || undefined}
          className={cx(INPUT_CLASSES, error ? 'border-wicket' : 'border-line-strong', isPassword && 'pr-11')}
          {...inputProps}
        />
        {isPassword ? (
          <button
            type="button"
            onClick={() => setRevealed((value) => !value)}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-md text-muted hover:text-ink"
            aria-label={revealed ? 'Hide password' : 'Show password'}
            aria-pressed={revealed}
          >
            {revealed ? <EyeOffIcon /> : <EyeIcon />}
          </button>
        ) : null}
      </div>
      {error ? (
        <p id={errorId} className="text-sm font-medium text-wicket-ink">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
