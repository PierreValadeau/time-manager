import { useId, useRef, useState, type FormEvent } from 'react';
import { CLOCKING_ROLES, hasRole, MANAGER_ROLES, useCurrentUser } from '../auth/auth-context';
import {
  Alert,
  Button,
  Pagination,
  RequiredFieldsNote,
  SelectField,
  Table,
  TextField,
  useToast,
  type TableColumn,
} from '../components/ui';
import {
  canCancel,
  formatLeave,
  LEAVE_STATUS_LABELS,
  LEAVES_PAGE_SIZE,
  MAX_LEAVE_DAY,
  MAX_LEAVE_DAYS,
  MIN_LEAVE_DAY,
  useCancelLeave,
  useCreateLeave,
  useDecideLeave,
  useManagedLeaves,
  useMyLeaves,
  type Decision,
  type Leave,
  type LeaveStatus,
  type ManagedLeave,
} from '../lib/leaves';
import { appDay, daysBetween } from '../lib/periods';
import { fullName } from '../lib/team';
import { errorMessage } from '../lib/team-management';
import { useNow } from '../lib/time';
import './LeavesPage.css';

type FormErrors = { startDate?: string; endDate?: string };

function checkDates(startDate: string, endDate: string): FormErrors {
  if (!startDate || !endDate) {
    return {
      startDate: startDate ? undefined : 'Indiquez le premier jour.',
      endDate: endDate ? undefined : 'Indiquez le dernier jour.',
    };
  }
  const validYear = (day: string) => day >= MIN_LEAVE_DAY && day <= MAX_LEAVE_DAY;
  const yearError = 'Indiquez l’année sur 4 chiffres, par exemple 2026.';
  if (!validYear(startDate)) return { startDate: yearError };
  if (!validYear(endDate)) return { endDate: yearError };
  if (endDate < startDate) return { endDate: 'Le dernier jour ne peut pas être avant le premier.' };
  if (daysBetween(startDate, endDate).length > MAX_LEAVE_DAYS)
    return { endDate: `Un congé dure au plus ${MAX_LEAVE_DAYS} jours.` };
  return {};
}

function LeaveForm() {
  const titleId = useId();
  const showToast = useToast();
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  const startRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLInputElement>(null);
  const create = useCreateLeave(leave => {
    showToast(`Demande envoyée : ${formatLeave(leave)}`);
    setStartDate('');
    setEndDate('');
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (create.isPending) return;
    const next = checkDates(startDate, endDate);
    setErrors(next);
    if (next.startDate) return startRef.current?.focus();
    if (next.endDate) return endRef.current?.focus();
    create.mutate({ startDate, endDate });
  };

  return (
    <section className="card" aria-labelledby={titleId}>
      <h2 id={titleId}>Déclarer un congé</h2>
      <form className="leave-form" onSubmit={handleSubmit} noValidate>
        <RequiredFieldsNote />
        <div className="leave-dates">
          <TextField
            ref={startRef}
            label="Premier jour"
            type="date"
            min={MIN_LEAVE_DAY}
            max={MAX_LEAVE_DAY}
            required
            value={startDate}
            error={errors.startDate}
            onChange={event => setStartDate(event.target.value)}
          />
          <TextField
            ref={endRef}
            label="Dernier jour"
            type="date"
            required
            hint="Inclus dans le congé."
            min={startDate || MIN_LEAVE_DAY}
            max={MAX_LEAVE_DAY}
            value={endDate}
            error={errors.endDate}
            onChange={event => setEndDate(event.target.value)}
          />
        </div>
        <Alert tone="error">
          {create.isError && errorMessage(create.error, 'La demande a échoué. Réessayez.')}
        </Alert>
        <div className="leave-actions">
          <Button type="submit" loading={create.isPending}>
            Envoyer la demande
          </Button>
        </div>
      </form>
    </section>
  );
}

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="leave-error">
      <Alert tone="error">{message}</Alert>
      <Button variant="secondary" onClick={onRetry}>
        Réessayer
      </Button>
    </div>
  );
}

function MyLeaves({ today }: { today: string }) {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const showToast = useToast();
  const [page, setPage] = useState(1);
  const leaves = useMyLeaves(page);
  const cancel = useCancelLeave(leave => {
    showToast(`Congé annulé : ${formatLeave(leave)}`);
    // The button leaves with its row
    headingRef.current?.focus();
  });

  const columns: TableColumn<Leave>[] = [
    { key: 'period', header: 'Période', render: formatLeave },
    { key: 'status', header: 'Statut', render: leave => LEAVE_STATUS_LABELS[leave.status] },
    {
      key: 'action',
      header: 'Action',
      align: 'end',
      render: leave =>
        canCancel(leave, today) ? (
          <Button variant="secondary" loading={cancel.isPending} onClick={() => cancel.mutate(leave)}>
            Annuler <span className="visually-hidden">le congé {formatLeave(leave)}</span>
          </Button>
        ) : (
          '-'
        ),
    },
  ];

  return (
    <section className="card" aria-labelledby={titleId}>
      <h2 id={titleId} ref={headingRef} tabIndex={-1}>
        Mes congés
      </h2>
      <Alert tone="error">
        {cancel.isError && errorMessage(cancel.error, 'L’annulation a échoué. Réessayez.')}
      </Alert>
      {leaves.isError && (
        <LoadError message="Impossible de charger vos congés." onRetry={() => void leaves.refetch()} />
      )}
      {leaves.isPending && (
        <p role="status" className="text-muted">
          Chargement de vos congés…
        </p>
      )}
      {leaves.data && (
        <div className="leave-list" aria-busy={leaves.isPlaceholderData}>
          <Table
            caption="Liste de mes congés"
            columns={columns}
            rows={leaves.data.data}
            getRowKey={leave => leave.id}
            emptyMessage="Aucun congé déclaré."
          />
          <Pagination
            label="Pages de mes congés"
            page={page}
            limit={LEAVES_PAGE_SIZE}
            total={leaves.data.meta.total}
            onChange={setPage}
          />
        </div>
      )}
    </section>
  );
}

const STATUS_FILTERS: { value: LeaveStatus; label: string }[] = [
  { value: 'pending', label: 'En attente' },
  { value: 'approved', label: 'Approuvés' },
  { value: 'rejected', label: 'Refusés' },
];

const DECISIONS: { status: Decision; label: string; done: string }[] = [
  { status: 'approved', label: 'Approuver', done: 'approuvé' },
  { status: 'rejected', label: 'Refuser', done: 'refusé' },
];

function ManagedLeaves({ userId }: { userId: string }) {
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const showToast = useToast();
  const [status, setStatus] = useState<LeaveStatus>('pending');
  const [page, setPage] = useState(1);
  const leaves = useManagedLeaves(status, page);
  const decide = useDecideLeave((leave, decision) => {
    const done = DECISIONS.find(d => d.status === decision)?.done;
    showToast(`Congé de ${fullName(leave.user)} ${done}`);
    headingRef.current?.focus();
  });

  const columns: TableColumn<ManagedLeave>[] = [
    {
      key: 'name',
      header: 'Salarié',
      render: leave => `${fullName(leave.user)}${leave.userId === userId ? ' (vous)' : ''}`,
    },
    { key: 'period', header: 'Période', render: formatLeave },
    {
      key: 'action',
      header: 'Action',
      align: 'end',
      // A past decision can still be reversed
      render: leave => (
        <div className="leave-decisions">
          {DECISIONS.filter(d => d.status !== leave.status).map(decision => (
            <Button
              key={decision.status}
              variant={decision.status === 'approved' ? 'primary' : 'secondary'}
              loading={decide.isPending}
              onClick={() => decide.mutate({ leave, status: decision.status })}
            >
              {decision.label}{' '}
              <span className="visually-hidden">
                le congé de {fullName(leave.user)}, {formatLeave(leave)}
              </span>
            </Button>
          ))}
        </div>
      ),
    },
  ];

  return (
    <section className="card" aria-labelledby={titleId}>
      <h2 id={titleId} ref={headingRef} tabIndex={-1}>
        Congés à valider
      </h2>
      <div className="leave-filter">
        <SelectField
          label="Statut"
          value={status}
          options={STATUS_FILTERS}
          onChange={event => {
            decide.reset();
            setPage(1);
            setStatus(event.target.value as LeaveStatus);
          }}
        />
      </div>
      <Alert tone="error">
        {decide.isError && errorMessage(decide.error, 'La décision n’a pas été enregistrée. Réessayez.')}
      </Alert>
      {leaves.isError && (
        <LoadError message="Impossible de charger les congés à valider." onRetry={() => void leaves.refetch()} />
      )}
      {leaves.isPending && (
        <p role="status" className="text-muted">
          Chargement des congés…
        </p>
      )}
      {leaves.data && (
        <div className="leave-list" aria-busy={leaves.isPlaceholderData}>
          <Table
            caption="Congés des salariés"
            columns={columns}
            // The rows of the previous filter or page must not be decided on
            rows={leaves.isPlaceholderData ? [] : leaves.data.data}
            getRowKey={leave => leave.id}
            emptyMessage={leaves.isPlaceholderData ? 'Chargement des congés…' : 'Aucun congé avec ce statut.'}
          />
          <Pagination
            label="Pages des congés à valider"
            page={page}
            limit={LEAVES_PAGE_SIZE}
            total={leaves.data.meta.total}
            onChange={setPage}
          />
        </div>
      )}
    </section>
  );
}

function LeavesPage() {
  const user = useCurrentUser();
  // Rolls the date over at midnight
  const today = appDay(useNow(60_000));

  return (
    <div className="leaves">
      {hasRole(user, MANAGER_ROLES) && <ManagedLeaves userId={user.id} />}
      {hasRole(user, CLOCKING_ROLES) && (
        <>
          <LeaveForm />
          <MyLeaves today={today} />
        </>
      )}
    </div>
  );
}

export default LeavesPage;
