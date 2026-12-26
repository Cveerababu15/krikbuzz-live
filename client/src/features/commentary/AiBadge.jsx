// Marks a commentary line written by AI. Template lines get no label.
export function AiBadge() {
  return (
    <span
      title="Written by AI from this ball's recorded data"
      className="inline-flex shrink-0 items-center rounded-sm border border-brand/40 bg-brand-soft px-1.5 py-px font-display text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-brand"
    >
      <span aria-hidden="true">AI</span>
      <span className="sr-only">AI-generated commentary</span>
    </span>
  );
}
