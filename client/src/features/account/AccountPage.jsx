import { useNavigate } from 'react-router';
import { useAuth } from '../auth/useAuth.js';
import { Button } from '../../components/Button.jsx';
import { SectionHeading } from '../../components/SectionHeading.jsx';
import { LogOutIcon } from '../../components/icons/index.jsx';
import { formatDateTime } from '../../lib/format.js';
import { usePageTitle } from '../../hooks/usePageTitle.js';

const ROLE_LABEL = { fan: 'Fan', admin: 'Admin' };

// Protected page: shows the signed-in account from the login/signup response.
export function AccountPage() {
  usePageTitle('Account');
  const { user, expiresAt } = useAuth();
  const navigate = useNavigate();

  const rows = [
    ['Display name', user.name],
    ['Email', user.email],
    ['Account type', ROLE_LABEL[user.role] ?? user.role],
    ['Member since', formatDateTime(user.createdAt) ?? '–'],
    ['Session ends', expiresAt ? formatDateTime(expiresAt * 1000) : '–'],
  ];

  return (
    <div className="mx-auto w-full max-w-[90rem] px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="font-display text-4xl font-bold uppercase tracking-wide text-ink">Your account</h1>
      <div className="mt-8 max-w-2xl rounded-lg border border-line bg-surface shadow-panel">
        <div className="border-b border-line px-5 py-4">
          <SectionHeading>Profile</SectionHeading>
        </div>
        <dl className="divide-y divide-line">
          {rows.map(([label, value]) => (
            <div key={label} className="grid gap-1 px-5 py-3.5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-4">
              <dt className="text-sm font-semibold text-muted">{label}</dt>
              <dd className="min-w-0 break-words text-ink">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="border-t border-line px-5 py-4">
          <Button
            variant="secondary"
            onClick={() => navigate('/logout', { replace: true })}
          >
            <span className="flex items-center gap-2">
              <LogOutIcon size={16} />
              Log out
            </span>
          </Button>
        </div>
      </div>
    </div>
  );
}
