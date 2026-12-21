import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/auth-context';
import { LOGIN_PATH } from '../auth/guards';
import AuthLayout from '../components/AuthLayout';
import { Alert, Button, RequiredFieldsNote, TextField } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { APP_NAME } from '../lib/page-title';
import { INVALID_PASSWORD_MESSAGE, newPasswordError } from '../lib/validation';
import { FORGOT_PASSWORD_PATH } from './LoginPage';

type FieldErrors = { password?: string; confirmation?: string };

// What the page shows: the form, a link that no longer works, or the confirmation
type View = 'form' | 'expired' | 'saved';

const EXPIRED_TITLE = 'Lien invalide ou expiré';

function resetErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) {
    return 'Trop de tentatives. Réessayez dans quelques minutes.';
  }
  return 'Enregistrement impossible pour le moment. Réessayez dans quelques instants.';
}

// Field refused by the backend in a 400
function isRefused(error: unknown, field: string): boolean {
  return error instanceof ApiError && error.status === 400 && !!error.details?.some((detail) => detail.field === field);
}

// Token of the emailed link: read once, kept in memory only, then removed from the URL and the history
function useResetToken(): string {
  const [searchParams] = useSearchParams();
  const [token] = useState(() => searchParams.get('token') ?? '');
  const { pathname, search } = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (search) void navigate(pathname, { replace: true });
  }, [navigate, pathname, search]);

  return token;
}

// Used for a forgotten password and for the first password of a new account
function ResetPasswordPage() {
  const token = useResetToken();
  const { logout } = useAuth();
  const [view, setView] = useState<View>(token ? 'form' : 'expired');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmationRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  // The focused button disappears with the form: without this, keyboard focus would be lost.
  // Without a token there was no form, so the focus is left alone
  useEffect(() => {
    if (token && view !== 'form') titleRef.current?.focus();
  }, [token, view]);

  // The tab follows the heading: runs after AuthLayout has set the route title (WCAG 2.4.2)
  useEffect(() => {
    if (view === 'expired') document.title = `${EXPIRED_TITLE} · ${APP_NAME}`;
  }, [view]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;

    const errors: FieldErrors = {
      password: newPasswordError(password),
      confirmation: confirmation === password ? undefined : 'Les deux mots de passe sont différents.',
    };
    setFieldErrors(errors);
    setFormError('');
    // Focus the first invalid field so its error is read out (WCAG 3.3.1)
    if (errors.password) {
      passwordRef.current?.focus();
      return;
    }
    if (errors.confirmation) {
      confirmationRef.current?.focus();
      return;
    }

    setPending(true);
    try {
      await api.post('/auth/password/reset', { token, newPassword: password });
      // Someone still signed in would be sent from the login page to the home page
      await logout();
      setView('saved');
    } catch (error) {
      if (isRefused(error, 'token')) {
        setView('expired');
      } else if (isRefused(error, 'newPassword')) {
        setFieldErrors({ password: INVALID_PASSWORD_MESSAGE });
        passwordRef.current?.focus();
      } else {
        setFormError(resetErrorMessage(error));
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <AuthLayout
      title={view === 'expired' ? EXPIRED_TITLE : undefined}
      intro={view === 'form' ? 'Choisissez le mot de passe de votre compte Trinity Market.' : undefined}
      titleRef={titleRef}
    >
      {view === 'form' && (
        <form className="auth-form" noValidate onSubmit={handleSubmit}>
          <RequiredFieldsNote />
          <TextField
            ref={passwordRef}
            label="Nouveau mot de passe"
            hint="12 caractères minimum"
            type="password"
            name="new-password"
            autoComplete="new-password"
            required
            value={password}
            error={fieldErrors.password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <TextField
            ref={confirmationRef}
            label="Confirmer le mot de passe"
            type="password"
            name="confirm-password"
            autoComplete="new-password"
            required
            value={confirmation}
            error={fieldErrors.confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
          {/* Kept mounted so the message is announced when it appears */}
          <Alert tone="error">{formError}</Alert>
          <div className="auth-actions">
            <Button type="submit" loading={pending}>
              Enregistrer
            </Button>
          </div>
        </form>
      )}

      {view === 'expired' && (
        <>
          {/* Can mount already filled: the focused heading announces the problem */}
          <Alert tone="error">Ce lien ne fonctionne plus. Demandez-en un nouveau.</Alert>
          <div className="auth-actions">
            <Link to={FORGOT_PASSWORD_PATH} className="btn btn-primary">
              Demander un nouveau lien
            </Link>
          </div>
        </>
      )}

      {/* Outside the form to stay mounted */}
      <Alert tone="success">{view === 'saved' && 'Votre mot de passe est enregistré.'}</Alert>
      {view === 'saved' && (
        <div className="auth-actions">
          <Link to={LOGIN_PATH} className="btn btn-primary">
            Se connecter
          </Link>
        </div>
      )}
    </AuthLayout>
  );
}

export default ResetPasswordPage;
