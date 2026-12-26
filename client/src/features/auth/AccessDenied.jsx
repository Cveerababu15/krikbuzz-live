import { ButtonLink } from '../../components/Button.jsx';
import { ShieldIcon } from '../../components/icons/index.jsx';
import { usePageTitle } from '../../hooks/usePageTitle.js';

const ROLE_TEXT = { admin: 'an admin account', fan: 'a fan account' };

export function AccessDenied({ role }) {
  usePageTitle('Access denied');
  return (
    <div className="mx-auto flex max-w-[90rem] flex-col items-start gap-4 px-4 py-16 sm:px-6">
      <span className="grid size-12 place-items-center rounded-lg bg-wicket-soft text-wicket-ink">
        <ShieldIcon size={24} />
      </span>
      <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-ink">Access denied</h1>
      <p className="max-w-prose text-ink-2">This page needs {ROLE_TEXT[role] ?? 'a different account'}. You're signed in with an account that can't open it.</p>
      <ButtonLink to="/" variant="secondary" viewTransition>
        Back to matches
      </ButtonLink>
    </div>
  );
}
