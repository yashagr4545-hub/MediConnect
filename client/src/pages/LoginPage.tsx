import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import Alert from '../components/Alert';
import AuthLayout from '../components/AuthLayout';
import Button from '../components/Button';
import FormInput from '../components/FormInput';
import PasswordInput from '../components/PasswordInput';
import { useAuth } from '../context/AuthContext';
import { parseApiError } from '../services/apiClient';
import { ROUTES, dashboardPathForRole } from '../routes/paths';
import type { Role } from '../types/auth';
import { validateEmail } from '../utils/validation';

interface LoginLocationState {
  from?: string;
  notice?: string;
}

const ROLE_PATHS: Record<Role, string> = {
  PATIENT: ROUTES.PATIENT_DASHBOARD,
  DOCTOR: ROUTES.DOCTOR_DASHBOARD,
  ADMIN: ROUTES.ADMIN_DASHBOARD,
};

export default function LoginPage() {
  const { login, notice, clearNotice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state ?? null) as LoginLocationState | null;

  // A notice (for example "You have been logged out safely.") is shown on this
  // page once. The local copy keeps it visible while the shared notice is cleared.
  const [displayNotice, setDisplayNotice] = useState<string | null>(notice ?? state?.notice ?? null);
  useEffect(() => {
    if (notice) {
      setDisplayNotice(notice);
      clearNotice();
    }
  }, [notice, clearNotice]);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string | null; password?: string | null }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const emailError = validateEmail(email);
    const passwordError = password ? null : 'Enter your password';
    setErrors({ email: emailError, password: passwordError });
    setFormError(null);

    if (emailError || passwordError) return;

    setSubmitting(true);
    try {
      const user = await login({ email: email.trim(), password });
      const requestedPath = state?.from;
      const dashboardPaths: string[] = Object.values(ROLE_PATHS);
      // Allow returning to a public page (for example a doctor's slots page)
      // after sign-in. Other protected pages always use the role dashboard.
      const safePublicPath =
        typeof requestedPath === 'string' &&
        requestedPath.startsWith('/') &&
        !requestedPath.startsWith('//') &&
        !requestedPath.startsWith('/login') &&
        !requestedPath.startsWith('/register') &&
        !dashboardPaths.includes(requestedPath);
      const target =
        requestedPath && ROLE_PATHS[user.role] === requestedPath
          ? requestedPath
          : safePublicPath
            ? requestedPath
            : dashboardPathForRole(user.role);
      navigate(target, { replace: true });
    } catch (error) {
      const parsed = parseApiError(error, 'Login failed. Please try again.');
      setErrors({
        email: parsed.fieldErrors.email ?? null,
        password: parsed.fieldErrors.password ?? null,
      });
      setFormError(parsed.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Welcome back"
      description="Log in to manage your appointments and care in one place."
    >
      {displayNotice && <Alert variant="success">{displayNotice}</Alert>}

      {formError && (
        <Alert variant="error" title="We could not log you in">
          {formError}
        </Alert>
      )}

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <FormInput
          id="login-email"
          name="email"
          label="Email address"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="name@example.com"
          value={email}
          onChange={(value) => {
            setEmail(value);
            if (errors.email) setErrors((current) => ({ ...current, email: null }));
          }}
          onBlur={() => setErrors((current) => ({ ...current, email: validateEmail(email) }))}
          error={errors.email}
          required
          disabled={submitting}
        />

        <PasswordInput
          id="login-password"
          name="password"
          label="Password"
          autoComplete="current-password"
          value={password}
          onChange={(value) => {
            setPassword(value);
            if (errors.password) setErrors((current) => ({ ...current, password: null }));
          }}
          error={errors.password}
          required
          disabled={submitting}
        />

        <div className="auth-form-row">
          <button type="button" className="link-button" disabled title="Password recovery is planned for a later phase">
            Forgot password? <span className="soon-badge">Coming soon</span>
          </button>
        </div>

        <Button type="submit" fullWidth loading={submitting} loadingLabel="Logging in...">
          Log in
        </Button>
      </form>

      <p className="auth-switch">
        New to MediConnect? <Link to={ROUTES.REGISTER}>Create an account</Link>
      </p>
      <p className="auth-help">Need help? Ask the hospital reception desk for assistance.</p>
    </AuthLayout>
  );
}
