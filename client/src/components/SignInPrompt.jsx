import { useLocation } from 'react-router';
import { ButtonLink } from './Button.jsx';
import { Notice } from './StateMessages.jsx';

// What a match-centre action shows when the visitor can't use it:
// signed out -> a log-in prompt that returns here; wrong role -> why not.
export function SignInPrompt({ action }) {
  const location = useLocation();
  const from = `${location.pathname}${location.search}`;
  return (
    <div className="flex flex-col items-start gap-3 rounded-lg border border-line bg-surface-2 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-ink-2">Log in with a fan account to {action}.</p>
      <div className="flex shrink-0 gap-2">
        <ButtonLink to="/login" state={{ from }} size="sm">
          Log in
        </ButtonLink>
        <ButtonLink to="/signup" state={{ from }} size="sm" variant="secondary">
          Sign up
        </ButtonLink>
      </div>
    </div>
  );
}

export function RoleNotice({ children }) {
  return <Notice tone="info">{children}</Notice>;
}
