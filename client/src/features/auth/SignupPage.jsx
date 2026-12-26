import { Link, useLocation, useNavigate } from 'react-router';
import { AuthLayout } from './AuthLayout.jsx';
import { useAuth } from './useAuth.js';
import { useAuthForm } from './useAuthForm.js';
import { NAME_MAX, PASSWORD_MIN, validateSignup } from './authValidation.js';
import { safeRedirectPath } from './redirect.js';
import { TextField } from '../../components/TextField.jsx';
import { Button } from '../../components/Button.jsx';
import { Notice } from '../../components/StateMessages.jsx';
import { usePageTitle } from '../../hooks/usePageTitle.js';

export function SignupPage() {
  usePageTitle('Sign up');
  const { signup } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const form = useAuthForm({
    initialValues: { name: '', email: '', password: '' },
    validate: validateSignup,
    fields: ['name', 'email', 'password'],
    submit: async ({ name, email, password }) => {
      await signup({ name: name.trim(), email: email.trim(), password });
      navigate(safeRedirectPath(location.state?.from), { replace: true });
    },
    mapError: (error) =>
      error?.status === 409 ? { fieldErrors: { email: 'This email is already registered. Log in instead.' } } : null,
  });

  return (
    <AuthLayout
      title="Create account"
      subtitle="Create a free fan account for Krikbuzz Live."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" state={location.state} viewTransition className="font-semibold text-brand hover:underline">
            Log in
          </Link>
        </>
      }
    >
      <form noValidate onSubmit={form.onSubmit} className="grid gap-5">
        {form.formError ? (
          <Notice tone="error" role="alert">
            {form.formError}
          </Notice>
        ) : null}
        <TextField label="Display name" autoComplete="nickname" maxLength={NAME_MAX} hint="Shown to other fans." {...form.bind('name')} />
        <TextField label="Email" type="email" autoComplete="email" inputMode="email" spellCheck={false} {...form.bind('email')} />
        <TextField
          label="Password"
          type="password"
          autoComplete="new-password"
          hint={`At least ${PASSWORD_MIN} characters.`}
          {...form.bind('password')}
        />
        <Button type="submit" size="lg" block loading={form.submitting} loadingLabel="Creating account…">
          Create account
        </Button>
      </form>
    </AuthLayout>
  );
}
