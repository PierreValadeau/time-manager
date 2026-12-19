import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { LOGIN_PATH } from '../auth/guards';
import AuthLayout from '../components/AuthLayout';
import { Alert, Button, RequiredFieldsNote, TextField } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { emailError, INVALID_EMAIL_MESSAGE } from '../lib/validation';

function forgotErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) {
    return 'Trop de demandes. Réessayez dans quelques minutes.';
  }
  return 'Envoi impossible pour le moment. Réessayez dans quelques instants.';
}

function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string>();
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  // The focused button disappears with the form: without this, keyboard focus would be lost
  useEffect(() => {
    if (sent) titleRef.current?.focus();
  }, [sent]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;

    const trimmedEmail = email.trim();
    const invalidEmail = emailError(trimmedEmail);
    setFieldError(invalidEmail);
    setFormError('');
    if (invalidEmail) {
      emailRef.current?.focus();
      return;
    }

    setPending(true);
    try {
      await api.post('/auth/password/forgot', { email: trimmedEmail });
      setSent(true);
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) {
        setFieldError(INVALID_EMAIL_MESSAGE);
        emailRef.current?.focus();
      } else {
        setFormError(forgotErrorMessage(error));
      }
    } finally {
      setPending(false);
    }
  };

  const backLink = (
    <Link to={LOGIN_PATH} className="auth-link">
      Retour à la connexion
    </Link>
  );

  return (
    <AuthLayout
      intro={sent ? undefined : 'Saisissez votre email. Nous vous enverrons un lien pour choisir un nouveau mot de passe.'}
      titleRef={titleRef}
    >
      {!sent && (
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
            error={fieldError}
            onChange={(event) => setEmail(event.target.value)}
          />
          {/* Kept mounted so the message is announced when it appears */}
          <Alert tone="error">{formError}</Alert>
          <div className="auth-actions">
            <Button type="submit" loading={pending}>
              Envoyer le lien
            </Button>
            {backLink}
          </div>
        </form>
      )}

      {/* Outside the form to stay mounted. Same message for every email: it must not reveal who has an account */}
      <Alert tone="success">
        {sent && 'Si un compte existe pour cet email, un lien vient d’être envoyé. Il est valable 15 minutes.'}
      </Alert>
      {sent && backLink}
    </AuthLayout>
  );
}

export default ForgotPasswordPage;
