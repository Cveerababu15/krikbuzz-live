import { ButtonLink } from '../components/Button.jsx';
import { usePageTitle } from '../hooks/usePageTitle.js';

export function NotFoundPage({ title = 'Page not found', message = "This page doesn't exist. It may have moved, or the link may be wrong." }) {
  usePageTitle(title);
  return (
    <div className="mx-auto flex max-w-[90rem] flex-col items-start gap-4 px-4 py-16 sm:px-6 sm:py-24">
      <p className="font-display text-7xl font-bold leading-none text-brand sm:text-8xl" aria-hidden="true">
        404
      </p>
      <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-ink">{title}</h1>
      <p className="max-w-prose text-ink-2">{message}</p>
      <ButtonLink to="/" viewTransition>
        Back to matches
      </ButtonLink>
    </div>
  );
}
