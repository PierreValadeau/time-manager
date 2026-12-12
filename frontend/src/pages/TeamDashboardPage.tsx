import { WarningCircleIcon } from '@phosphor-icons/react';
import { useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import { useSearchParams } from 'react-router';
import { useCurrentUser } from '../auth/auth-context';
import PeriodPicker from '../components/PeriodPicker';
import {
  Alert,
  Button,
  RequiredFieldsNote,
  SelectField,
  Table,
  TextField,
  useToast,
  type TableColumn,
} from '../components/ui';
import { ApiError } from '../lib/api';
import {
  ANOMALY_LOOKBACK_DAYS,
  appDay,
  isPeriodPreset,
  lastDays,
  parseDay,
  rangeFor,
  type PeriodPreset,
} from '../lib/periods';
import {
  formatPercent,
  fromLocalInput,
  fullName,
  sessionLabel,
  toLocalInput,
  useCorrectSession,
  useManagedTeams,
  useTeamAnomalies,
  useTeamReport,
  useTeamSummary,
  type TeamSession,
  type TeamSummary,
} from '../lib/team';
import { formatDuration, useNow } from '../lib/time';
import './TeamDashboardPage.css';

const TEAM_PARAM = 'equipe';
const PERIOD_PARAM = 'periode';
// Complete weeks give the weekly average and overtime something to measure
const DEFAULT_TEAM_PERIOD: PeriodPreset = 'last-30-days';
const EMPTY = '-';
const MAX_REASON_LENGTH = 500;

const NOTHING_DAILY = 'Aucun jour travaillé et terminé sur la période.';
const NOTHING_WEEKLY = 'Aucune semaine complète et terminée sur la période.';

const minutesOrEmpty = (minutes: number | null) =>
  minutes === null ? EMPTY : formatDuration(minutes);

function plural(count: number, singular: string, pluralForm = `${singular}s`) {
  return `${count} ${count > 1 ? pluralForm : singular}`;
}

function Kpi({ label, value, empty }: { label: string; value: string; empty?: string }) {
  return (
    <div className="card team-kpi">
      <dt className="card-kicker">{label}</dt>
      <dd className="team-kpi-value">{value}</dd>
      {value === EMPTY && empty && <dd className="field-hint">{empty}</dd>}
    </div>
  );
}

function Indicators({ teamId, from, to }: { teamId: string; from: string; to: string }) {
  const titleId = useId();
  const summary = useTeamSummary(teamId, from, to);
  const report = useTeamReport(teamId, from, to);

  let content;
  if (summary.isError || report.isError) {
    content = (
      <div className="card team-error">
        <Alert tone="error">Impossible de charger les indicateurs de l’équipe.</Alert>
        <Button
          variant="secondary"
          onClick={() => Promise.all([summary.refetch(), report.refetch()])}
        >
          Réessayer
        </Button>
      </div>
    );
  } else if (!summary.data || !report.data) {
    content = <p className="card text-muted">Chargement des indicateurs…</p>;
  } else {
    const { punctualityRate, overtimeMinutes } = report.data.kpis;
    content = (
      <div
        aria-busy={summary.isPlaceholderData || report.isPlaceholderData}
        className="team-indicators"
      >
        <dl className="team-kpis">
          <Kpi
            label="Ponctualité"
            value={formatPercent(punctualityRate.value)}
            empty="Aucun jour travaillé sur la période."
          />
          <Kpi
            label="Heures supplémentaires"
            value={minutesOrEmpty(overtimeMinutes.value)}
            empty={NOTHING_WEEKLY}
          />
          <Kpi
            label="Moyenne par jour"
            value={minutesOrEmpty(summary.data.averageDailyMinutes)}
            empty={NOTHING_DAILY}
          />
          <Kpi
            label="Moyenne par semaine"
            value={minutesOrEmpty(summary.data.averageWeeklyMinutes)}
            empty={NOTHING_WEEKLY}
          />
        </dl>
        <Members summary={summary.data} />
      </div>
    );
  }

  return (
    <section aria-labelledby={titleId} className="team-section">
      <h2 id={titleId}>Indicateurs</h2>
      {content}
    </section>
  );
}

type MemberRow = TeamSummary['members'][number];

const MEMBER_COLUMNS: TableColumn<MemberRow>[] = [
  { key: 'name', header: 'Membre', render: fullName },
  {
    key: 'daily',
    header: 'Moyenne par jour',
    align: 'end',
    render: row => minutesOrEmpty(row.averageDailyMinutes),
  },
  {
    key: 'weekly',
    header: 'Moyenne par semaine',
    align: 'end',
    render: row => minutesOrEmpty(row.averageWeeklyMinutes),
  },
];

function Members({ summary }: { summary: TeamSummary }) {
  const titleId = useId();
  return (
    <section className="card" aria-labelledby={titleId}>
      <h3 id={titleId}>Détail par membre</h3>
      <Table
        caption="Moyennes par membre"
        columns={MEMBER_COLUMNS}
        rows={summary.members}
        getRowKey={row => row.userId}
        emptyMessage="Cette équipe n’a aucun membre."
      />
      <p className="field-hint">
        « {EMPTY} » : rien à mesurer. Le jour et la semaine en cours ne sont pas comptés, ni ceux
        qui contiennent une session à corriger.
      </p>
    </section>
  );
}

// "N sessions à corriger": visible on arrival, one link per session
function AnomalyBanner({
  sessions,
  onOpen,
}: {
  sessions: TeamSession[] | undefined;
  onOpen: (id: string) => void;
}) {
  const count = sessions?.length ?? 0;
  return (
    <div className="team-banner" data-empty={count === 0 || undefined}>
      <Alert tone="info" icon={WarningCircleIcon}>
        {count > 0 &&
          `${plural(count, 'session', 'sessions')} à corriger sur les ${ANOMALY_LOOKBACK_DAYS} derniers jours : ` +
            'elles ne comptent pas dans les indicateurs.'}
      </Alert>
      {count > 0 && (
        <ul className="team-banner-links">
          {sessions!.map(session => (
            <li key={session.id}>
              <a href={`#session-${session.id}`} onClick={() => onOpen(session.id)}>
                {sessionLabel(session)}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function correctionError(error: unknown): string {
  if (!(error instanceof ApiError)) return 'La correction a échoué. Réessayez.';
  if (error.code === 'VALIDATION_ERROR' && error.details?.some(d => d.field === 'clockOut'))
    return 'Le départ doit être après l’arrivée et ne peut pas être dans le futur.';
  if (error.status === 409 || error.status === 403 || error.status === 404) return error.message;
  return 'La correction a échoué. Réessayez.';
}

function CorrectionForm({
  session,
  id,
  onDone,
}: {
  session: TeamSession;
  id: string;
  onDone: (corrected: boolean) => void;
}) {
  const showToast = useToast();
  const correct = useCorrectSession();
  const [clockIn, setClockIn] = useState(toLocalInput(session.clockIn));
  const [clockOut, setClockOut] = useState(session.clockOut ? toLocalInput(session.clockOut) : '');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ clockOut?: string; reason?: string }>({});
  const max = toLocalInput(new Date().toISOString());

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    // Same rules as the API, checked first for a precise message
    const next: typeof errors = {};
    if (!clockIn || !clockOut) next.clockOut = 'Renseignez l’arrivée et le départ.';
    else if (clockOut <= clockIn) next.clockOut = 'Le départ doit être après l’arrivée.';
    else if (clockOut > max) next.clockOut = 'Le départ ne peut pas être dans le futur.';
    if (!reason.trim()) next.reason = 'Indiquez le motif de la correction.';
    setErrors(next);
    if (next.clockOut || next.reason) return;
    correct.mutate(
      {
        id: session.id,
        clockIn: fromLocalInput(clockIn),
        clockOut: fromLocalInput(clockOut),
        reason,
      },
      {
        onSuccess: () => {
          showToast(`Session de ${fullName(session.user)} corrigée`);
          onDone(true);
        },
      }
    );
  };

  return (
    <form id={id} className="team-correction" onSubmit={handleSubmit} noValidate>
      <RequiredFieldsNote />
      <div className="team-correction-times">
        <TextField
          label="Arrivée"
          type="datetime-local"
          required
          max={max}
          value={clockIn}
          onChange={event => setClockIn(event.target.value)}
        />
        <TextField
          label="Départ"
          type="datetime-local"
          required
          max={max}
          value={clockOut}
          error={errors.clockOut}
          onChange={event => setClockOut(event.target.value)}
        />
      </div>
      <TextField
        label="Motif"
        hint="Enregistré avec la session."
        required
        maxLength={MAX_REASON_LENGTH}
        error={errors.reason}
        value={reason}
        onChange={event => setReason(event.target.value)}
      />
      <Alert tone="error">{correct.isError && correctionError(correct.error)}</Alert>
      <div className="team-correction-actions">
        <Button type="submit" loading={correct.isPending}>
          Enregistrer la correction
        </Button>
        <Button variant="ghost" onClick={() => onDone(false)}>
          Annuler
        </Button>
      </div>
    </form>
  );
}

function SessionsToCorrect({
  sessions,
  isError,
  retry,
  openId,
  setOpenId,
  headingRef,
}: {
  sessions: TeamSession[] | undefined;
  isError: boolean;
  retry: () => void;
  openId: string | null;
  setOpenId: (id: string | null) => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const titleId = useId();
  const formId = useId();

  let content;
  if (isError) {
    content = (
      <div className="team-error">
        <Alert tone="error">Impossible de charger les sessions à corriger.</Alert>
        <Button variant="secondary" onClick={retry}>
          Réessayer
        </Button>
      </div>
    );
  } else if (!sessions) {
    content = <p className="text-muted">Chargement des sessions…</p>;
  } else if (sessions.length === 0) {
    content = (
      <p className="text-muted">
        Aucune session à corriger sur les {ANOMALY_LOOKBACK_DAYS} derniers jours.
      </p>
    );
  } else {
    content = (
      <ul className="team-sessions">
        {sessions.map(session => {
          const open = openId === session.id;
          const sessionFormId = `${formId}-${session.id}`;
          return (
            // Target of the banner links
            <li
              key={session.id}
              id={`session-${session.id}`}
              className="team-session"
              tabIndex={-1}
            >
              <div className="team-session-head">
                <span>{sessionLabel(session)}</span>
                <Button
                  variant="secondary"
                  aria-expanded={open}
                  aria-controls={open ? sessionFormId : undefined}
                  onClick={() => setOpenId(open ? null : session.id)}
                >
                  Corriger{' '}
                  <span className="visually-hidden">la session de {fullName(session.user)}</span>
                </Button>
              </div>
              {open && (
                <CorrectionForm
                  session={session}
                  id={sessionFormId}
                  onDone={corrected => {
                    setOpenId(null);
                    // The session leaves the list: keep the focus on something that stays
                    if (corrected) headingRef.current?.focus();
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <section aria-labelledby={titleId} className="card team-section">
      <h2 id={titleId} ref={headingRef} tabIndex={-1}>
        Sessions à corriger
      </h2>
      {content}
    </section>
  );
}

function TeamDashboard({
  teamId,
  preset,
  today,
}: {
  teamId: string;
  preset: PeriodPreset;
  today: string;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const range = rangeFor(preset, parseDay(today));
  const lookback = lastDays(parseDay(today), ANOMALY_LOOKBACK_DAYS);
  const anomalies = useTeamAnomalies(teamId, lookback.from, lookback.to);

  return (
    <>
      <AnomalyBanner sessions={anomalies.data?.data} onOpen={setOpenId} />
      <Indicators teamId={teamId} from={range.from} to={range.to} />
      <SessionsToCorrect
        sessions={anomalies.data?.data}
        isError={anomalies.isError}
        retry={() => anomalies.refetch()}
        openId={openId}
        setOpenId={setOpenId}
        headingRef={headingRef}
      />
    </>
  );
}

function TeamDashboardPage() {
  const user = useCurrentUser();
  // Rolls the dates over at midnight
  const today = appDay(useNow(60_000));
  const [searchParams, setSearchParams] = useSearchParams();
  const teams = useManagedTeams(user);

  const periodParam = searchParams.get(PERIOD_PARAM);
  const preset = isPeriodPreset(periodParam) ? periodParam : DEFAULT_TEAM_PERIOD;

  if (teams.isPending) return <p className="card text-muted">Chargement de vos équipes…</p>;
  if (teams.isError) {
    return (
      <div className="card team-error">
        <Alert tone="error">Impossible de charger vos équipes.</Alert>
        <Button variant="secondary" onClick={() => teams.refetch()}>
          Réessayer
        </Button>
      </div>
    );
  }
  if (teams.data.length === 0) {
    return (
      <p className="card text-muted">
        {user.role === 'admin'
          ? 'Aucune équipe n’existe pour l’instant.'
          : 'Vous ne gérez aucune équipe pour l’instant.'}
      </p>
    );
  }

  const teamParam = searchParams.get(TEAM_PARAM);
  const team = teams.data.find(t => t.id === teamParam) ?? teams.data[0];

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    next.set(key, value);
    setSearchParams(next, { preventScrollReset: true });
  };

  return (
    <div className="team-dashboard">
      <div className="team-controls">
        <SelectField
          label="Équipe"
          value={team.id}
          options={teams.data.map(t => ({ value: t.id, label: t.name }))}
          onChange={event => update(TEAM_PARAM, event.target.value)}
        />
        <PeriodPicker value={preset} onChange={next => update(PERIOD_PARAM, next)} />
      </div>
      {/* key: the open form belongs to one team */}
      <TeamDashboard key={team.id} teamId={team.id} preset={preset} today={today} />
    </div>
  );
}

export default TeamDashboardPage;
