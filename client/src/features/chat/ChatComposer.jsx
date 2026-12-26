import { useId } from 'react';
import { Button } from '../../components/Button.jsx';
import { cx } from '../../lib/cx.js';
import { measureDraft } from '../../lib/text.js';
import { useCountdown } from '../../hooks/useCountdown.js';
import { MAX_CHAT_LENGTH } from '../../api/chat.js';

// The message box. Enter sends (Shift+Enter is not needed: chat is one line).
// The counter uses the server's cleaning rules, so it never disagrees with it.
export function ChatComposer({ draft, onDraftChange, onSend, sending, sendError, cooldownUntil, onDismissError }) {
  const inputId = useId();
  const counterId = `${inputId}-counter`;
  const errorId = `${inputId}-error`;
  const { length, empty, tooLong } = measureDraft(draft, MAX_CHAT_LENGTH);
  const secondsLeft = useCountdown(cooldownUntil);
  const coolingDown = secondsLeft > 0;
  const canSend = !empty && !tooLong && !sending && !coolingDown;

  const submit = (event) => {
    event.preventDefault();
    if (canSend) onSend();
  };

  return (
    <form onSubmit={submit} className="grid gap-2 border-t border-line bg-surface px-3 py-3 sm:px-4" noValidate>
      {sendError ? (
        <div role="alert" id={errorId} className="flex items-start justify-between gap-3 rounded-md border border-wicket/40 bg-wicket-soft px-3 py-2 text-sm text-ink">
          <span>
            {sendError.message}
            {sendError.kind === 'rateLimited' && coolingDown ? ` You can send again in ${secondsLeft}s.` : ''}
          </span>
          {onDismissError ? (
            <button type="button" onClick={onDismissError} className="shrink-0 font-semibold text-muted hover:text-ink" aria-label="Dismiss message">
              ×
            </button>
          ) : null}
        </div>
      ) : null}
      <label htmlFor={inputId} className="sr-only">
        Message
      </label>
      <textarea
        id={inputId}
        rows={2}
        value={draft}
        onChange={(event) => onDraftChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) submit(event);
        }}
        placeholder="Say something about the match…"
        aria-invalid={tooLong || undefined}
        aria-describedby={[counterId, sendError ? errorId : null].filter(Boolean).join(' ')}
        className={cx(
          'block w-full min-w-0 resize-none rounded-md border bg-surface px-3 py-2 text-[0.9375rem] text-ink placeholder:text-muted focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/40',
          tooLong ? 'border-wicket' : 'border-line-strong',
        )}
      />
      <div className="flex items-center justify-between gap-3">
        <span id={counterId} className={cx('text-[0.8125rem] tabular-nums', tooLong ? 'font-semibold text-wicket-ink' : 'text-muted')}>
          {length}/{MAX_CHAT_LENGTH}
          {tooLong ? ' · too long' : ''}
          {coolingDown && sendError?.kind !== 'rateLimited' ? ` · wait ${secondsLeft}s` : ''}
        </span>
        <Button type="submit" size="sm" disabled={!canSend} loading={sending} loadingLabel="Sending…">
          {coolingDown ? `Wait ${secondsLeft}s` : 'Send'}
        </Button>
      </div>
    </form>
  );
}
