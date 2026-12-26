import { cx } from '../../lib/cx.js';
import { factKindLabel, refusalExplanation } from './askRules.js';

// One question and the server's reply, shown exactly as received. Answers are
// written by the server from stored match data; the facts it used can be
// expanded underneath. Refusals say why in plain language.
export function AskAnswer({ entry }) {
  const { response } = entry;
  const answered = response.answered === true;
  return (
    <article className="overflow-hidden rounded-lg border border-line bg-surface shadow-panel" aria-label={`Question: ${entry.question}`}>
      <p className="border-b border-line bg-surface-2 px-4 py-2.5 text-sm font-semibold text-ink-2">
        <span className="sr-only">You asked: </span>
        {entry.question}
      </p>
      <div className="grid gap-2 px-4 py-3">
        {answered ? (
          <>
            <p className="font-display text-[0.75rem] font-semibold uppercase tracking-[0.12em] text-green-ink">Answer</p>
            <p className="break-words text-[0.9375rem] leading-relaxed text-ink">{response.answer}</p>
            {response.facts?.length ? (
              <details className="group mt-1">
                <summary className="cursor-pointer text-sm font-semibold text-brand hover:underline">
                  Based on {response.facts.length} match {response.facts.length === 1 ? 'fact' : 'facts'}
                </summary>
                <ul className="mt-2 grid gap-1.5">
                  {response.facts.map((fact) => (
                    <li key={fact.id} className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-2 rounded-md bg-surface-2 px-3 py-2 text-sm">
                      <span className="font-semibold text-muted">{factKindLabel(fact.kind)}</span>
                      <span className="break-words text-ink-2">{fact.text}</span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        ) : (
          <>
            <p className={cx('font-display text-[0.75rem] font-semibold uppercase tracking-[0.12em] text-saffron-ink')}>Couldn't answer</p>
            <p className="break-words text-[0.9375rem] leading-relaxed text-ink">{response.answer}</p>
            <p className="text-sm text-muted">{refusalExplanation(response.reason)}</p>
          </>
        )}
      </div>
    </article>
  );
}
