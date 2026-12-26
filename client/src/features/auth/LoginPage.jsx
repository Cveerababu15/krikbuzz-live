import { Link, useLocation, useNavigate } from 'react-router';
import { AuthLayout } from './AuthLayout.jsx';
import { useAuth } from './useAuth.js';
import { useAuthForm } from './useAuthForm.js';
import { validateLogin } from './authValidation.js';
import { safeRedirectPath } from './redirect.js';
import { TextField } from '../../components/TextField.jsx';
import { Button } from '../../components/Button.jsx';
import { Notice } from '../../components/StateMessages.jsx';
import { usePageTitle } from '../../hooks/usePageTitle.js';

export function LoginPage() {
  usePageTitle('Log in');
  const { login, notice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from;

  const form = useAuthForm({
    initialValues: { email: '', password: '' },
    validate: validateLogin,
    fields: ['email', 'password'],
    submit: async ({ email, password }) => {
      await login({ email: email.trim(), password });
      navigate(safeRedirectPath(from), { replace: true });
    },
  });

  return (
    <AuthLayout
      title="Log in"
      subtitle="Follow the match with your Krikbuzz account."
      footer={
        <>
          New to Krikbuzz Live?{' '}
          <Link to="/signup" state={location.state} viewTransition className="font-semibold text-brand hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      <form noValidate onSubmit={form.onSubmit} className="grid gap-5" aria-describedby={form.formError ? 'login-error' : undefined}>
        {notice ? <Notice tone="warning" role="status">{notice}</Notice> : null}
        {from && !notice ? <Notice tone="info">Log in to continue.</Notice> : null}
        {form.formError ? (
          <Notice tone="error" role="alert">
            <span id="login-error">{form.formError}</span>
          </Notice>
        ) : null}
        <TextField label="Email" type="email" autoComplete="email" inputMode="email" spellCheck={false} {...form.bind('email')} />
        <TextField label="Password" type="password" autoComplete="current-password" {...form.bind('password')} />
        <Button type="submit" size="lg" block loading={form.submitting} loadingLabel="Logging in…">
          Log in
        </Button>
      </form>
    </AuthLayout>
  );
}
