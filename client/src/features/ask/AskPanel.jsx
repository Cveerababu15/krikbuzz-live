import { useId, useRef } from 'react';
import { useAuth } from '../auth/useAuth.js';
import { Button } from '../../components/Button.jsx';
import { SectionHeading } from '../../components/SectionHeading.jsx';
import { SignInPrompt } from '../../components/SignInPrompt.jsx';
import { useCountdown } from '../../hooks/useCountdown.js';
import { cx } from '../../lib/cx.js';
import { measureDraft } from '../../lib/text.js';
import { MAX_QUESTION_LENGTH } from '../../api/ask.js';
import { EXAMPLE_QUESTIONS } from './askRules.js';
import { AskAnswer } from './AskAnswer.jsx';

// Ask questions about this match (any logged-in user). Answers come from the
// server's stored data; the client shows them as received.
export function AskPanel({ ask, setDraft, submit, dismissError }) {
  const { user } = useAuth();
  const inputId = useId();
  const inputRef = useRef(null);
  const { length, empty, tooLong } = measureDraft(ask.draft, MAX_QUESTION_LENGTH);
  const secondsLeft = useCountdown(ask.cooldownUntil);
  const coolingDown = secondsLeft > 0;
  const canAsk = !empty && !tooLong && !ask.asking && !coolingDown;
  const latest = ask.history[0];

  const onSubmit = (event) => {
    event.preventDefault();
    if (canAsk) submit();
  };

  return (
    <section aria-labelledby="ask-heading" className="grid gap-4">
      <SectionHeading id="ask-heading">Ask the Match</SectionHeading>
      <p className="text-sm text-ink-2">
        Ask about the score, players, overs, extras, wickets or the result. Answers are written from this playthrough's recorded data, and you can see the facts behind each one.
      </p>

      {!user ? (
        <SignInPrompt action="ask questions about this match" />
      ) : (
        <form onSubmit={onSubmit} noValidate className="grid gap-3 rounded-lg border border-line bg-surface p-4 shadow-panel">
          <label htmlFor={inputId} className="text-sm font-semibold text-ink-2">
            Your question
          </label>
          <textarea
            id={inputId}
            ref={inputRef}
            rows={3}
            value={ask.draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) onSubmit(event);
            }}
            aria-invalid={tooLong || undefined}
            aria-describedby={`${inputId}-count`}
            className={cx(
              'block w-full min-w-0 resize-y rounded-md border bg-surface px-3 py-2 text-[0.9375rem] text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/40',
              tooLong ? 'border-wicket' : 'border-line-strong',
            )}
          />
          <div className="flex flex-wrap gap-2" aria-label="Example questions" role="group">
            {EXAMPLE_QUESTIONS.map((question) => (
              <button
                key={question}
                type="button"
                onClick={() => {
                  setDraft(question);
                  inputRef.current?.focus();
                }}
                className="rounded-full border border-line-strong bg-surface-2 px-3 py-1 text-[0.8125rem] font-semibold text-ink-2 hover:bg-surface-3"
              >
                {question}
              </button>
            ))}
          </div>
          {ask.error ? (
            <div role="alert" className="flex items-start justify-between gap-3 rounded-md border border-wicket/40 bg-wicket-soft px-3 py-2 text-sm text-ink">
              <span>
                {ask.error.message}
                {ask.error.kind === 'rateLimited' && coolingDown ? ` You can ask again in ${secondsLeft}s.` : ''}
              </span>
              <button type="button" onClick={dismissError} className="shrink-0 font-semibold text-muted hover:text-ink" aria-label="Dismiss message">
                ×
              </button>
            </div>
          ) : null}
          <div className="flex items-center justify-between gap-3">
            <span id={`${inputId}-count`} className={cx('text-[0.8125rem] tabular-nums', tooLong ? 'font-semibold text-wicket-ink' : 'text-muted')}>
              {length}/{MAX_QUESTION_LENGTH}
              {tooLong ? ' · too long' : ''}
            </span>
            <Button type="submit" size="sm" disabled={!canAsk} loading={ask.asking} loadingLabel="Checking the match data…">
              {coolingDown ? `Wait ${secondsLeft}s` : 'Ask'}
            </Button>
          </div>
        </form>
      )}

      <p className="sr-only" aria-live="polite">
        {latest ? (latest.response.answered ? 'Answer ready.' : "Couldn't answer that question.") : ''}
      </p>

      {ask.history.length > 0 ? (
        <section aria-labelledby="ask-history-heading" className="grid gap-3">
          <h3 id="ask-history-heading" className="text-sm font-semibold text-muted">
            This session, newest first
          </h3>
          {ask.history.map((entry) => (
            <AskAnswer key={entry.id} entry={entry} />
          ))}
        </section>
      ) : null}
    </section>
  );
}
