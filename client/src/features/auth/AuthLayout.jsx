import { Link } from 'react-router';

const POINTS = [
  ['Ball by ball', 'Every delivery the moment it is recorded, grouped by over.'],
  ['Live scorebug', 'Score, overs, run rate and the chase equation, always in view.'],
  ['Checked scorecard', 'Batting and bowling figures shown only when they add up to the official totals.'],
];

// Split layout for login and signup: a navy broadcast panel and the form.
export function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div className="mx-auto grid w-full max-w-[90rem] lg:min-h-[calc(100dvh-3.75rem-4.5rem)] lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="relative hidden overflow-hidden bg-bug px-10 py-12 text-bug-ink lg:flex lg:flex-col lg:justify-between">
        <div className="absolute inset-y-0 left-0 flex w-1.5 flex-col" aria-hidden="true">
          <span className="flex-1 bg-saffron" />
          <span className="flex-1 bg-white" />
          <span className="flex-1 bg-green" />
        </div>
        <div>
          <p className="font-display text-sm font-semibold uppercase tracking-[0.2em] text-bug-accent">Krikbuzz Live</p>
          <p className="mt-4 max-w-md font-display text-5xl font-bold uppercase leading-[0.95] tracking-tight">
            Every ball.
            <br />
            As it happens.
          </p>
        </div>
        <ul className="mt-12 grid gap-5">
          {POINTS.map(([heading, text]) => (
            <li key={heading} className="grid grid-cols-[auto_1fr] gap-x-3 border-t border-bug-line pt-4">
              <span aria-hidden="true" className="mt-1.5 size-2 rounded-full bg-bug-accent" />
              <div>
                <p className="font-display text-lg font-semibold uppercase tracking-wide">{heading}</p>
                <p className="text-sm text-bug-muted">{text}</p>
              </div>
            </li>
          ))}
        </ul>
      </aside>
      <section className="flex items-start justify-center px-4 py-10 sm:px-6 sm:py-16 lg:items-center">
        <div className="w-full max-w-md">
          <h1 className="font-display text-4xl font-bold uppercase leading-none tracking-wide text-ink">{title}</h1>
          {subtitle ? <p className="mt-2 text-ink-2">{subtitle}</p> : null}
          <div className="mt-8">{children}</div>
          {footer ? <div className="mt-6 border-t border-line pt-5 text-sm text-ink-2">{footer}</div> : null}
          <p className="mt-6 text-sm">
            <Link to="/" viewTransition className="text-muted hover:text-ink">
              ← Back to live matches
            </Link>
          </p>
        </div>
      </section>
    </div>
  );
}
