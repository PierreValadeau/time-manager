import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useCurrentUser } from '../auth/auth-context';
import { ApiError } from '../lib/api';
import { fullName, type Person } from '../lib/team';
import { formatDuration } from '../lib/time';
import { errorMessage, useManagers, useSaveTeam, type Team } from '../lib/team-management';
import { useServerValue } from '../lib/useServerValue';
import { Alert, Button, Field, RequiredFieldsNote, SelectField, TextField, useToast } from './ui';

const MAX_NAME_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 500;
const BREAK_CHOICES = [30, 45, 60, 75, 90, 120];

type FormErrors = { name?: string; description?: string; managerId?: string };

function serverErrors(error: Error): FormErrors {
  if (!(error instanceof ApiError)) return {};
  if (error.status === 409) return { name: error.message };
  const has = (field: string) => error.details?.some(detail => detail.field === field);
  return {
    ...(has('name') && { name: `Indiquez un nom de ${MAX_NAME_LENGTH} caractères au plus.` }),
    ...(has('description') && {
      description: `La description est limitée à ${MAX_DESCRIPTION_LENGTH} caractères.`,
    }),
    ...(has('managerId') && { managerId: 'Choisissez un manager dont le compte est actif.' }),
  };
}

export default function TeamForm({ team }: { team?: Team }) {
  const user = useCurrentUser();
  const navigate = useNavigate();
  const showToast = useToast();
  const managers = useManagers();

  // The API requires the admin to name a manager
  const currentManager: Person | undefined =
    team?.manager ?? (user.role === 'manager' ? user : undefined);
  const [name, setName] = useServerValue(team?.name ?? '');
  const [description, setDescription] = useServerValue(team?.description ?? '');
  const [managerId, setManagerId] = useServerValue(currentManager?.id ?? '');
  const [breakMinutes, setBreakMinutes] = useServerValue(String(team?.breakMinutes ?? ''));
  const [errors, setErrors] = useState<FormErrors>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const managerRef = useRef<HTMLSelectElement>(null);

  const save = useSaveTeam(team?.id, saved =>
    showToast(team ? `Équipe ${saved.name} modifiée` : `Équipe ${saved.name} créée`)
  );

  // Shows the errors and moves the focus to the first one; false when there are none
  const reportErrors = (next: FormErrors) => {
    setErrors(next);
    if (next.name) nameRef.current?.focus();
    else if (next.description) descriptionRef.current?.focus();
    else if (next.managerId) managerRef.current?.focus();
    else return false;
    return true;
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const invalid = reportErrors({
      ...(!name.trim() && { name: 'Indiquez le nom de l’équipe.' }),
      ...(!managerId && { managerId: 'Choisissez le manager de l’équipe.' }),
    });
    if (invalid) return;
    save.mutate(
      {
        name: name.trim(),
        description: description.trim() || null,
        managerId,
        breakMinutes: breakMinutes ? Number(breakMinutes) : null,
      },
      {
        // Not called once the user has left the page
        onSuccess: saved => navigate(`/equipes/${saved.id}`, { replace: true }),
        onError: error => reportErrors(serverErrors(error)),
      }
    );
  };

  // The current manager stays selectable while the list loads
  const people: Person[] = [...(managers.data ?? [])];
  if (currentManager && !people.some(person => person.id === currentManager.id))
    people.unshift(currentManager);
  const options = people.map(person => ({ value: person.id, label: fullName(person) }));
  if (!currentManager) options.unshift({ value: '', label: 'Choisir un manager' });

  // The API accepts any duration: one set elsewhere stays selectable
  const breaks = new Set([...BREAK_CHOICES, ...(breakMinutes ? [Number(breakMinutes)] : [])]);
  const breakOptions = [
    { value: '', label: 'Aucune déduction' },
    ...[...breaks].sort((a, b) => a - b).map(n => ({ value: String(n), label: formatDuration(n) })),
  ];

  const givesAway = user.role === 'manager' && managerId !== user.id;
  const hasFieldError = Boolean(errors.name || errors.description || errors.managerId);

  return (
    <form className="card team-form" onSubmit={handleSubmit} noValidate>
      <RequiredFieldsNote />
      <TextField
        ref={nameRef}
        label="Nom"
        required
        maxLength={MAX_NAME_LENGTH}
        autoComplete="off"
        error={errors.name}
        value={name}
        onChange={event => setName(event.target.value)}
      />
      <Field label="Description" error={errors.description}>
        {control => (
          <textarea
            {...control}
            ref={descriptionRef}
            className="input"
            maxLength={MAX_DESCRIPTION_LENGTH}
            value={description}
            onChange={event => setDescription(event.target.value)}
          />
        )}
      </Field>
      <SelectField
        ref={managerRef}
        label="Manager"
        required
        options={options}
        hint={
          givesAway
            ? 'Seul ce manager pourra ensuite modifier l’équipe, vous ne le pourrez plus.'
            : undefined
        }
        error={errors.managerId}
        value={managerId}
        onChange={event => setManagerId(event.target.value)}
      />
      <SelectField
        label="Pause méridienne"
        options={breakOptions}
        hint="Déduite des journées de plus de 6 h sans pause pointée, sans descendre sous 6 h. S’applique à partir de la prochaine arrivée."
        value={breakMinutes}
        onChange={event => setBreakMinutes(event.target.value)}
      />
      {managers.isError && (
        <div className="team-error">
          <Alert tone="error">Impossible de charger la liste des managers.</Alert>
          <Button variant="secondary" onClick={() => managers.refetch()}>
            Réessayer
          </Button>
        </div>
      )}
      <Alert tone="error">
        {save.isError &&
          !hasFieldError &&
          errorMessage(save.error, 'L’enregistrement a échoué. Réessayez.')}
      </Alert>
      <div className="team-actions">
        <Button type="submit" loading={save.isPending}>
          {team ? 'Enregistrer' : 'Créer l’équipe'}
        </Button>
        <Link to={team ? `/equipes/${team.id}` : '/equipes'} className="btn btn-secondary">
          Annuler
        </Link>
      </div>
    </form>
  );
}
