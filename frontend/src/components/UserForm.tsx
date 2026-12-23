import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { ROLE_LABELS, useCurrentUser, type Role } from '../auth/auth-context';
import { MAX_NAME_LENGTH, parsePhoneNumber, refusedField } from '../lib/account';
import { ApiError } from '../lib/api';
import { fullName } from '../lib/team';
import { errorMessage } from '../lib/team-management';
import { SETUP_LINK_HOURS, useSaveUser, type ManagedUser } from '../lib/user-management';
import { useServerValue } from '../lib/useServerValue';
import { emailError, INVALID_EMAIL_MESSAGE } from '../lib/validation';
import { Alert, Button, RequiredFieldsNote, SelectField, TextField, useToast } from './ui';

// In the order of the form: the focus goes to the first one in error
const FIELDS = ['firstName', 'lastName', 'email', 'phoneNumber', 'role'] as const;
type FormErrors = Partial<Record<(typeof FIELDS)[number], string>>;

// Shown when the API refuses a field (400)
const INVALID_MESSAGES: Required<FormErrors> = {
  firstName: `Saisissez un prénom de ${MAX_NAME_LENGTH} caractères au plus.`,
  lastName: `Saisissez un nom de ${MAX_NAME_LENGTH} caractères au plus.`,
  email: INVALID_EMAIL_MESSAGE,
  phoneNumber: 'Saisissez un numéro valide, par exemple 06 12 34 56 78 ou +33612345678.',
  role: 'Choisissez un autre rôle.',
};

// The API never gives the admin role
const ROLE_OPTIONS = (['employee', 'manager'] as const).map(role => ({
  value: role,
  label: ROLE_LABELS[role],
}));

function serverErrors(error: unknown): FormErrors {
  if (error instanceof ApiError && error.status === 409) {
    // The other 409: a demoted manager who still manages a team
    if (error.details?.some(detail => detail.field === 'role'))
      return { role: 'Cette personne gère encore une équipe. Confiez-la d’abord à un autre manager depuis la page Équipes.' };
    return { email: 'Cet email est déjà utilisé par un autre compte.' };
  }
  return Object.fromEntries(
    FIELDS.filter(field => refusedField(error, field)).map(field => [field, INVALID_MESSAGES[field]])
  );
}

// Creation form, or edition form when a user is given
export default function UserForm({ user }: { user?: ManagedUser }) {
  const me = useCurrentUser();
  const navigate = useNavigate();
  const showToast = useToast();
  const [firstName, setFirstName] = useServerValue(user?.firstName ?? '');
  const [lastName, setLastName] = useServerValue(user?.lastName ?? '');
  const [email, setEmail] = useServerValue(user?.email ?? '');
  const [phoneNumber, setPhoneNumber] = useServerValue(user?.phoneNumber ?? '');
  const [role, setRole] = useServerValue(user?.role ?? 'employee');
  const [errors, setErrors] = useState<FormErrors>({});
  const formRef = useRef<HTMLFormElement>(null);

  const save = useSaveUser(user?.id, saved =>
    showToast(`Compte de ${fullName(saved)} ${user ? 'modifié' : 'créé'}`)
  );

  // Only the admin chooses a role, and an admin account keeps its own
  const canChooseRole = me.role === 'admin' && user?.role !== 'admin';
  const isDemotion = user?.role === 'manager' && role === 'employee';

  // Shows the errors and focuses the first invalid field (WCAG 3.3.1); false when there are none
  const reportErrors = (next: FormErrors) => {
    setErrors(next);
    const first = FIELDS.find(field => next[field]);
    if (first) formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
    return first !== undefined;
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;

    const input = { firstName: firstName.trim(), lastName: lastName.trim(), email: email.trim() };
    const phone = parsePhoneNumber(phoneNumber);
    const invalid = reportErrors({
      firstName: input.firstName ? undefined : 'Saisissez le prénom.',
      lastName: input.lastName ? undefined : 'Saisissez le nom.',
      email: input.email ? emailError(input.email) : 'Saisissez l’email.',
      phoneNumber: phone === undefined ? INVALID_MESSAGES.phoneNumber : undefined,
    });
    if (invalid) return;

    save.mutate(
      {
        ...input,
        phoneNumber: phone ?? (user ? null : undefined),
        ...(canChooseRole && { role: role as Role }),
      },
      {
        // Not called once the user has left the page
        onSuccess: () => navigate('/utilisateurs', { replace: true }),
        onError: error => reportErrors(serverErrors(error)),
      }
    );
  };

  const hasFieldError = FIELDS.some(field => errors[field]);

  return (
    <form ref={formRef} className="card team-form" onSubmit={handleSubmit} noValidate>
      <RequiredFieldsNote />
      {/* Before the fields, so a screen reader reaches it before the submit button */}
      {!user && me.role === 'manager' && (
        <p className="field-hint">
          Le compte sera créé avec le rôle Employé. Ajoutez-le ensuite à une de vos équipes : vous
          pourrez alors le modifier ou le supprimer.
        </p>
      )}
      {/* autoComplete off: the browser would suggest the details of the person signed in */}
      <TextField
        label="Prénom"
        name="firstName"
        autoComplete="off"
        required
        maxLength={MAX_NAME_LENGTH}
        value={firstName}
        error={errors.firstName}
        onChange={event => setFirstName(event.target.value)}
      />
      <TextField
        label="Nom"
        name="lastName"
        autoComplete="off"
        required
        maxLength={MAX_NAME_LENGTH}
        value={lastName}
        error={errors.lastName}
        onChange={event => setLastName(event.target.value)}
      />
      <TextField
        label="Email professionnel"
        hint={
          user
            ? 'Il sert aussi à se connecter.'
            : `La personne y recevra un lien, valable ${SETUP_LINK_HOURS} heures, pour choisir son mot de passe.`
        }
        type="email"
        name="email"
        autoComplete="off"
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
        autoComplete="off"
        value={phoneNumber}
        error={errors.phoneNumber}
        onChange={event => setPhoneNumber(event.target.value)}
      />
      {canChooseRole && (
        <SelectField
          label="Rôle"
          name="role"
          required
          options={ROLE_OPTIONS}
          hint={
            // Said before saving: the API refuses it with a 409
            isDemotion
              ? 'Si cette personne gère une équipe, confiez-la d’abord à un autre manager.'
              : undefined
          }
          value={role}
          error={errors.role}
          onChange={event => setRole(event.target.value)}
        />
      )}
      <Alert tone="error">
        {save.isError &&
          !hasFieldError &&
          errorMessage(save.error, 'L’enregistrement a échoué. Réessayez.')}
      </Alert>
      <div className="team-actions">
        <Button type="submit" loading={save.isPending}>
          {user ? 'Enregistrer' : 'Créer le compte'}
        </Button>
        <Link to="/utilisateurs" className="btn btn-secondary">
          Annuler
        </Link>
      </div>
    </form>
  );
}
