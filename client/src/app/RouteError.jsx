import { isRouteErrorResponse, useRouteError } from 'react-router';
import { NotFoundPage } from './NotFoundPage.jsx';
import { ButtonLink } from '../components/Button.jsx';

// Shown when rendering a route throws. React escapes the message; no HTML is injected.
export function RouteError() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />;
  return (
    <div className="mx-auto flex max-w-[90rem] flex-col items-start gap-4 px-4 py-16 sm:px-6">
      <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-ink">Something went wrong</h1>
      <p className="max-w-prose text-ink-2">The page hit an unexpected error. Reloading usually fixes it.</p>
      <div className="flex gap-2">
        <button type="button" onClick={() => window.location.reload()} className="rounded-md bg-brand-fill px-4 py-2 font-semibold text-on-brand">
          Reload
        </button>
        <ButtonLink to="/" variant="secondary">
          Back to matches
        </ButtonLink>
      </div>
    </div>
  );
}
