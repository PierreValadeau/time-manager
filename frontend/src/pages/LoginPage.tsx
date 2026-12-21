import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import { WindowsLogoIcon } from '@phosphor-icons/react';
import { useAuth } from '../auth/auth-context';
import { LOGIN_PATH, type LoginLocationState } from '../auth/guards';
import { microsoftErrorMessage } from '../auth/microsoft-errors';
import AuthLayout from '../components/AuthLayout';
import { Alert, Button, RequiredFieldsNote, TextField } from '../components/ui';
import { ApiError } from '../lib/api';
import { APP_NAME } from '../lib/page-title';
import { emailError } from '../lib/validation';
import '../auth/guards.css';

// Full page navigation: the backend redirects to Microsoft, then back to the app (KAN-19)
export const MICROSOFT_LOGIN_URL = '/api/v1/auth/microsoft';
export const FORGOT_PASSWORD_PATH = '/mot-de-passe-oublie';

// Region mounted empty, then filled: screen readers often skip a live region inserted already filled
function useMicrosoftError(): { hasError: boolean; message: string } {
  const [searchParams] = useSearchParams();
  const code = searchParams.get('erreur');
  const [message, setMessage] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setMessage(microsoftErrorMessage(code)), 0);
    return () => clearTimeout(timer);
  }, [code]);
  return { hasError: code !== null, message };
}

type FieldErrors = { email?: string; password?: string };

function validate(email: string, password: string): FieldErrors {
  const errors: FieldErrors = {};
  errors.email = emailError(email);
  if (!password) {
    errors.password = 'Saisissez votre mot de passe.';
  }
  return errors;
}

// Same message for an unknown email and a wrong password: the backend does not tell them apart
function loginErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Email ou mot de passe incorrect.';
    if (error.status === 429) return 'Trop de tentatives de connexion. Réessayez dans quelques minutes.';
    if (error.status === 400) return 'Vérifiez votre email et votre mot de passe.';
  }
  return 'Connexion impossible pour le moment. Réessayez dans quelques instants.';
}

// Page requested before the redirect to login, home otherwise
function useRedirectTarget(): string {
  const state = useLocation().state as LoginLocationState | null;
  const from = state?.from;
  return from && from.startsWith('/') && !from.startsWith(LOGIN_PATH) ? from : '/';
}

function LoginForm() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;

    const trimmedEmail = email.trim();
    const errors = validate(trimmedEmail, password);
    setFieldErrors(errors);
    setFormError('');
    // Focus the first invalid field so its error is read out (WCAG 3.3.1)
    if (errors.email) {
      emailRef.current?.focus();
      return;
    }
    if (errors.password) {
      passwordRef.current?.focus();
      return;
    }

    setPending(true);
    try {
      // On success the page re-renders as signed in and redirects
      await login({ email: trimmedEmail, password });
    } catch (error) {
      setFormError(loginErrorMessage(error));
      setPassword('');
      passwordRef.current?.focus();
      setPending(false);
    }
  };

  return (
    <form className="auth-form" noValidate onSubmit={handleSubmit}>
      <RequiredFieldsNote />
      <TextField
        ref={emailRef}
        label="Email professionnel"
        type="email"
        name="email"
        autoComplete="username"
        required
        value={email}
        error={fieldErrors.email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <TextField
        ref={passwordRef}
        label="Mot de passe"
        type="password"
        name="password"
        autoComplete="current-password"
        required
        value={password}
        error={fieldErrors.password}
        onChange={(event) => setPassword(event.target.value)}
      />
      {/* Kept mounted so the message is announced when it appears */}
      <Alert tone="error">{formError}</Alert>
      <div className="auth-actions">
        <Button type="submit" loading={pending}>
          Se connecter
        </Button>
        <Link to={FORGOT_PASSWORD_PATH} className="auth-link">
          Mot de passe oublié ?
        </Link>
      </div>
    </form>
  );
}

function LoginPage() {
  const auth = useAuth();
  const redirectTo = useRedirectTarget();
  const microsoftError = useMicrosoftError();

  if (auth.status === 'authenticated') {
    return <Navigate to={redirectTo} replace />;
  }

  if (auth.status === 'loading') {
    return (
      <main className="auth-screen">
        <h1 className="visually-hidden">{APP_NAME}</h1>
        <p role="status">Chargement de votre session…</p>
      </main>
    );
  }

  return (
    <AuthLayout intro="Utilisez votre compte Trinity Market. Les comptes sont créés par votre manager.">
      {microsoftError.hasError && <Alert tone="error">{microsoftError.message}</Alert>}

      <a href={MICROSOFT_LOGIN_URL} className="btn btn-secondary btn-block">
        <WindowsLogoIcon size={18} aria-hidden="true" />
        Se connecter avec Microsoft
      </a>

      <p className="auth-separator">ou par email</p>

      <LoginForm />
    </AuthLayout>
  );
}

export default LoginPage;
