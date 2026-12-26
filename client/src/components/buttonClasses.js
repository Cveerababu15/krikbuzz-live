import { cx } from '../lib/cx.js';

// Shared by <Button> and <ButtonLink> so links and buttons look identical.
const VARIANTS = {
  primary: 'bg-brand-fill text-on-brand hover:brightness-110 active:brightness-95 shadow-panel',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-surface-2',
  ghost: 'text-ink-2 hover:bg-surface-2 hover:text-ink',
  accent: 'bg-saffron text-on-saffron hover:brightness-105 active:brightness-95',
};

const SIZES = {
  sm: 'min-h-8 px-3 text-sm gap-1.5',
  md: 'min-h-10 px-4 text-[0.9375rem] gap-2',
  lg: 'min-h-12 px-5 text-base gap-2',
};

export function buttonClasses({ variant = 'primary', size = 'md', block = false, className } = {}) {
  return cx(
    'inline-flex items-center justify-center rounded-md font-semibold whitespace-nowrap select-none',
    'transition-[filter,background-color,color] duration-150',
    'disabled:cursor-not-allowed disabled:opacity-60 aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
    VARIANTS[variant],
    SIZES[size],
    block && 'w-full',
    className,
  );
}
