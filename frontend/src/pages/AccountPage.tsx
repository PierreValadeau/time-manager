import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Link } from 'react-router';
import { useAuth, useCurrentUser } from '../auth/auth-context';
import { Alert, Button, RequiredFieldsNote, TextField, useToast } from '../components/ui';
import {
  MAX_NAME_LENGTH,
  parsePhoneNumber,
  refusedField,
  useChangePassword,
  useDeleteAccount,
  useUpdateProfile,
} from '../lib/account';
import { ApiError } from '../lib/api';
import { useServerValue } from '../lib/useServerValue';
import {
  emailError,
  INVALID_EMAIL_MESSAGE,
  INVALID_PASSWORD_MESSAGE,
  newPasswordError,
} from '../lib/validation';
import './AccountPage.css';
import { FORGOT_PASSWORD_PATH } from './LoginPage';

const RATE_LIMITED_MESSAGE = 'Trop de tentatives. Réessayez dans quelques minutes.';

const OTHER_ACCOUNT_MESSAGE =
  'Un autre compte est maintenant connecté dans ce navigateur. Rechargez la page.';

const hasStatus = (error: unknown, status: number) =>
  error instanceof ApiError && error.status === status;

const PROFILE_FIELDS = ['firstName', 'lastName', 'email', 'phoneNumber'] as const;
type ProfileField = (typeof PROFILE_FIELDS)[number];
type ProfileErrors = Partial<Record<ProfileField, string>>;

const INVALID_PROFILE_MESSAGES: Record<ProfileField, string> = {
  firstName: `Saisissez un prénom de ${MAX_NAME_LENGTH} caractères au plus.`,
  lastName: `Saisissez un nom de ${MAX_NAME_LENGTH} caractères au plus.`,
  email: INVALID_EMAIL_MESSAGE,
  phoneNumber: 'Saisissez un numéro valide, par exemple 06 12 34 56 78 ou +33612345678.',
};

function serverProfileErrors(error: unknown): ProfileErrors {
  if (hasStatus(error, 409)) return { email: 'Cet email est déjà utilisé par un autre compte.' };
  return Object.fromEntries(
    PROFILE_FIELDS.filter(field => refusedField(error, field)).map(field => [
      field,
      INVALID_PROFILE_MESSAGES[field],
    ])
  );
}

function ProfileForm() {
  const user = useCurrentUser();
  const titleId = useId();
  const showToast = useToast();
  const update = useUpdateProfile(user.id);
  const [firstName, setFirstName] = useServerValue(user.firstName);
  const [lastName, setLastName] = useServerValue(user.lastName);
  const [email, setEmail] = useServerValue(user.email);
  const [phoneNumber, setPhoneNumber] = useServerValue(user.phoneNumber ?? '');
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [formError, setFormError] = useState('');
  const formRef = useRef<HTMLFormElement>(null);

  // Shows the errors and focuses the first invalid field (WCAG 3.3.1); false when there are none
  const reportErrors = (next: ProfileErrors) => {
    setErrors(next);
    const first = PROFILE_FIELDS.find(field => next[field]);
    if (first) formRef.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
    return first !== undefined;
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (update.isPending) return;
    setFormError('');

    const input = { firstName: firstName.trim(), lastName: lastName.trim(), email: email.trim() };
    const phone = parsePhoneNumber(phoneNumber);
    const invalid = reportErrors({
      firstName: input.firstName ? undefined : 'Saisissez votre prénom.',
      lastName: input.lastName ? undefined : 'Saisissez votre nom.',
      email: emailError(input.email),
      phoneNumber: phone === undefined ? INVALID_PROFILE_MESSAGES.phoneNumber : undefined,
    });
    if (invalid || phone === undefined) return;

    update.mutate(
      { ...input, phoneNumber: phone },
      {
        onSuccess: saved => {
          setFirstName(saved.firstName);
          setLastName(saved.lastName);
          setEmail(saved.email);
          setPhoneNumber(saved.phoneNumber ?? '');
          showToast('Informations enregistrées');
        },
        onError: error => {
          if (!reportErrors(serverProfileErrors(error))) {
            setFormError(
              hasStatus(error, 403)
                ? OTHER_ACCOUNT_MESSAGE
                : 'L’enregistrement a échoué. Réessayez dans quelques instants.'
            );
          }
        },
      }
    );
  };

  return (
    <section className="card" aria-labelledby={titleId}>
      <h2 id={titleId}>Mes informations</h2>
      <form ref={formRef} className="account-form" noValidate onSubmit={handleSubmit}>
        <RequiredFieldsNote />
        <TextField
          label="Prénom"
          name="firstName"
          autoComplete="given-name"
          required
          maxLength={MAX_NAME_LENGTH}
          value={firstName}
          error={errors.firstName}
          onChange={event => setFirstName(event.target.value)}
        />
        <TextField
          label="Nom"
          name="lastName"
          autoComplete="family-name"
          required
          maxLength={MAX_NAME_LENGTH}
          value={lastName}
          error={errors.lastName}
          onChange={event => setLastName(event.target.value)}
        />
        <TextField
          label="Email professionnel"
          hint="Il sert aussi à vous connecter."
          type="email"
          name="email"
          autoComplete="email"
          required
          value={email}
          error={errors.email}
          onChange={event => setEmail(event.target.value)}
        />
        <TextField
          label="Téléphone"
          hint="Facultatif, par exemple 06 12 34 56 78."
          type="tel"
          name="phoneNumber"
          autoComplete="tel"
          value={phoneNumber}
          error={errors.phoneNumber}
          onChange={event => setPhoneNumber(event.target.value)}
        />
        <Alert tone="error">{formError}</Alert>
        <div className="account-actions">
          <Button type="submit" loading={update.isPending}>
            Enregistrer
          </Button>
        </div>
      </form>
    </section>
  );
}

type PasswordErrors = { current?: string; next?: string; confirmation?: string };

function PasswordForm() {
  const titleId = useId();
  const showToast = useToast();
  const change = useChangePassword();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [errors, setErrors] = useState<PasswordErrors>({});
  const [formError, setFormError] = useState<ReactNode>('');
  const currentRef = useRef<HTMLInputElement>(null);
  const nextRef = useRef<HTMLInputElement>(null);
  const confirmationRef = useRef<HTMLInputElement>(null);

  const reportErrors = (found: PasswordErrors) => {
    setErrors(found);
    if (found.current) currentRef.current?.focus();
    else if (found.next) nextRef.current?.focus();
    else if (found.confirmation) confirmationRef.current?.focus();
    else return false;
    return true;
  };

  const handleError = (error: unknown) => {
    const refusedCurrent = refusedField(error, 'currentPassword');
    if (refusedCurrent?.issue === 'not_set') {
      // Account that only signs in with Microsoft
      setFormError(
        <>
          Votre compte n’a pas encore de mot de passe. Définissez-le depuis la page{' '}
          <Link to={FORGOT_PASSWORD_PATH}>Mot de passe oublié</Link>.
        </>
      );
    } else if (refusedCurrent) {
      setCurrent('');
      reportErrors({ current: 'Le mot de passe actuel est incorrect.' });
    } else if (refusedField(error, 'newPassword')) {
      reportErrors({ next: INVALID_PASSWORD_MESSAGE });
    } else {
      setFormError(
        hasStatus(error, 429)
          ? RATE_LIMITED_MESSAGE
          : 'Le changement de mot de passe a échoué. Réessayez dans quelques instants.'
      );
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (change.isPending) return;
    setFormError('');

    const invalid = reportErrors({
      current: current ? undefined : 'Saisissez votre mot de passe actuel.',
      next: newPasswordError(next),
      confirmation: confirmation === next ? undefined : 'Les deux mots de passe sont différents.',
    });
    if (invalid) return;

    change.mutate(
      { currentPassword: current, newPassword: next },
      {
        onSuccess: () => {
          setCurrent('');
          setNext('');
          setConfirmation('');
          showToast('Mot de passe modifié');
        },
        onError: handleError,
      }
    );
  };

  return (
    <section className="card" aria-labelledby={titleId}>
      <h2 id={titleId}>Mot de passe</h2>
      <p className="text-muted">Vos autres appareils seront déconnectés après le changement.</p>
      <form className="account-form" noValidate onSubmit={handleSubmit}>
        <RequiredFieldsNote />
        <TextField
          ref={currentRef}
          label="Mot de passe actuel"
          type="password"
          name="current-password"
          autoComplete="current-password"
          required
          value={current}
          error={errors.current}
          onChange={event => setCurrent(event.target.value)}
        />
        <TextField
          ref={nextRef}
          label="Nouveau mot de passe"
          hint="12 caractères minimum"
          type="password"
          name="new-password"
          autoComplete="new-password"
          required
          value={next}
          error={errors.next}
          onChange={event => setNext(event.target.value)}
        />
        <TextField
          ref={confirmationRef}
          label="Confirmer le nouveau mot de passe"
          type="password"
          name="confirm-password"
          autoComplete="new-password"
          required
          value={confirmation}
          error={errors.confirmation}
          onChange={event => setConfirmation(event.target.value)}
        />
        <Alert tone="error">{formError}</Alert>
        <div className="account-actions">
          <Button type="submit" loading={change.isPending}>
            Changer le mot de passe
          </Button>
          <Link to={FORGOT_PASSWORD_PATH}>Mot de passe oublié ?</Link>
        </div>
      </form>
    </section>
  );
}

function deletionError(error: unknown): string {
  if (hasStatus(error, 409))
    return 'Vous gérez encore une équipe : confiez-la d’abord à un autre manager, puis supprimez votre compte.';
  if (hasStatus(error, 403)) return OTHER_ACCOUNT_MESSAGE;
  return 'La suppression a échoué. Réessayez dans quelques instants.';
}

// Inline until the accessible modal exists (KAN-66)
function DeleteConfirmation({
  ref,
  onCancel,
}: {
  ref: RefObject<HTMLDivElement | null>;
  onCancel: () => void;
}) {
  const titleId = useId();
  const user = useCurrentUser();
  const { endSession } = useAuth();
  const showToast = useToast();
  const remove = useDeleteAccount(user.id, () => {
    showToast('Votre compte a été supprimé');
    endSession();
  });

  useEffect(() => ref.current?.focus(), [ref]);

  return (
    <div ref={ref} role="group" aria-labelledby={titleId} tabIndex={-1} className="account-confirm">
      <p id={titleId}>Supprimer définitivement votre compte ? Cette action est irréversible.</p>
      <Alert tone="error">
        {remove.isError && deletionError(remove.error)}
      </Alert>
      <div className="account-actions">
        <Button loading={remove.isPending} onClick={() => remove.mutate()}>
          Confirmer la suppression
        </Button>
        <Button variant="secondary" loading={remove.isPending} onClick={onCancel}>
          Annuler
        </Button>
      </div>
    </div>
  );
}

function DeleteAccount() {
  const titleId = useId();
  const [confirming, setConfirming] = useState(false);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);

  return (
    <section className="card" aria-labelledby={titleId}>
      <h2 id={titleId}>Supprimer mon compte</h2>
      <p className="text-muted">
        Vos informations personnelles sont effacées et vous ne pourrez plus vous connecter. Vos
        heures pointées sont conservées de façon anonyme.
      </p>
      <div className="account-actions">
        <Button
          ref={deleteRef}
          variant="secondary"
          aria-expanded={confirming}
          onClick={() => (confirming ? confirmRef.current?.focus() : setConfirming(true))}
        >
          Supprimer mon compte
        </Button>
      </div>
      {confirming && (
        <DeleteConfirmation
          ref={confirmRef}
          onCancel={() => {
            setConfirming(false);
            deleteRef.current?.focus();
          }}
        />
      )}
    </section>
  );
}

function AccountPage() {
  const user = useCurrentUser();
  const { retry: refreshProfile } = useAuth();
  // The profile dates from the page load: a manager may have edited it since
  useEffect(() => refreshProfile(), [refreshProfile]);

  return (
    <div key={user.id} className="account">
      <ProfileForm />
      <PasswordForm />
      {user.role !== 'admin' && <DeleteAccount />}
    </div>
  );
}

export default AccountPage;
