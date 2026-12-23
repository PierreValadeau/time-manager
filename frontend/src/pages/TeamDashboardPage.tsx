import { WarningCircleIcon } from '@phosphor-icons/react';
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react';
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
import type { Paginated } from '../lib/clocks';
import {
  ANOMALY_LOOKBACK_DAYS,
  appDay,
  isPeriodPreset,
  lastDays,
  parseDay,
  presetLabel,
  rangeFor,
  type PeriodPreset,
} from '../lib/periods';
import {
  editedInstant,
  formatPercent,
  fullName,
  sessionLabel,
  toLocalInput,
  useCorrectSession,
  useManagedTeams,
  useTeamAnomalies,
  useTeamReport,
  useTeamSummary,
  type Correction,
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
const MAX_BANNER_LINKS = 5;

const NOTHING_DAILY = 
  'Aucun jour travaillé, terminé et sans session à corriger sur la période.';
const NOTHING_OVERTIME =
  'Aucune semaine complète, terminée et sans session à corriger sur la période, hors semaines de congé.';
const NOTHING_WEEKLY =
  'Aucune semaine complète, terminée, sans session à corriger, congé ni jour férié sur la période.';

const minutesOrEmpty = (minutes: number | null) =>
  minutes === null ? EMPTY : formatDuration(minutes);

function plural(count: number, singular: string, pluralForm = `${singular}s`) {
  return `${count} ${count > 1 ? pluralForm : singular}`;
}

// A failed refresh keeps what is already on screen, an open form included
function LoadError({
  message,
  hasData,
  onRetry,
}: {
  message: string;
  hasData: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="team-error">
      <Alert tone="error">
        {hasData ? `${message} Les données affichées peuvent dater.` : message}
      </Alert>
      <Button variant="secondary" onClick={onRetry}>
        Réessayer
      </Button>
    </div>
  );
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

function Indicators({
  teamId,
  from,
  to,
  preset,
}: {
  teamId: string;
  from: string;
  to: string;
  preset: PeriodPreset;
}) {
  const titleId = useId();
  const summary = useTeamSummary(teamId, from, to);
  const report = useTeamReport(teamId, from, to);

  const hasData = Boolean(summary.data && report.data);
  const isError = summary.isError || report.isError;
  const isUpToDate = hasData && !isError && !summary.isPlaceholderData && !report.isPlaceholderData;

  let content;
  if (!summary.data || !report.data) {
    content = !isError && (
      <p role="status" className="card text-muted">
        Chargement des indicateurs…
      </p>
    );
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
            empty={NOTHING_OVERTIME}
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
      {/* Emptied while a new period loads, so its arrival is announced (WCAG 4.1.3) */}
      <p role="status" className="visually-hidden">
        {isUpToDate && `Indicateurs affichés : ${presetLabel(preset)}`}
      </p>
      {isError && (
        <div className="card">
          <LoadError
            message="Impossible de charger les indicateurs de l’équipe."
            hasData={hasData}
            onRetry={() => {
              void summary.refetch();
              void report.refetch();
            }}
          />
        </div>
      )}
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
  {
    key: 'without-break',
    header: 'Jours sans pause',
    align: 'end',
    render: row => row.daysWithoutBreak,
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
        qui contiennent une session à corriger. « Jours sans pause » : journées de plus de 6 h
        déclarées sans pause au départ, donc sans déduction. Une semaine avec un congé ou un jour férié ne
        compte pas dans la moyenne par semaine.
      </p>
    </section>
  );
}

// "N sessions à corriger": visible on arrival, one link per session
function AnomalyBanner({
  page,
  onOpen,
}: {
  page: Paginated<TeamSession> | undefined;
  onOpen: (id: string) => void;
}) {
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const sessions = page?.data ?? [];
  const total = page?.meta.total ?? 0;
  const hiddenCount = sessions.length - MAX_BANNER_LINKS;
  return (
    <div className="team-banner" data-empty={total === 0 || undefined}>
      <Alert tone="info" icon={WarningCircleIcon}>
        {total > 0 &&
          `${plural(total, 'session', 'sessions')} à corriger sur les ${ANOMALY_LOOKBACK_DAYS} derniers jours : ` +
            'elles ne comptent ni dans les moyennes ni dans les heures supplémentaires.'}
      </Alert>
      {sessions.length > 0 && (
        <ul id={listId} className="team-banner-links">
          {(expanded ? sessions : sessions.slice(0, MAX_BANNER_LINKS)).map(session => (
            <li key={session.id}>
              <a href={`#session-${session.id}`} onClick={() => onOpen(session.id)}>
                {sessionLabel(session)}
              </a>
            </li>
          ))}
        </ul>
      )}
      {hiddenCount > 0 && (
        <Button
          variant="ghost"
          className="team-banner-toggle"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Afficher moins de sessions' : `Afficher ${plural(hiddenCount, 'autre session', 'autres sessions')}`}
        </Button>
      )}
    </div>
  );
}

function correctionError(error: unknown): string {
  if (!(error instanceof ApiError)) return 'La correction a échoué. Réessayez.';
  if (error.code === 'VALIDATION_ERROR' && error.details?.some(d => d.field === 'clockOut'))
    return 'Le départ doit être après l’arrivée et ne peut pas être dans le futur.';
  if ([403, 404, 409, 429].includes(error.status)) return error.message;
  return 'La correction a échoué. Réessayez.';
}

type CorrectionState = ReturnType<typeof useCorrectSession>;
type SubmitCorrection = (session: TeamSession, correction: Correction) => void;

function CorrectionForm({
  session,
  id,
  correct,
  onSubmit,
  onCancel,
}: {
  session: TeamSession;
  id: string;
  correct: CorrectionState;
  onSubmit: SubmitCorrection;
  onCancel: () => void;
}) {
  const [clockIn, setClockIn] = useState(toLocalInput(session.clockIn));
  const [clockOut, setClockOut] = useState(session.clockOut ? toLocalInput(session.clockOut) : '');
  const [reason, setReason] = useState('');
  const [withoutBreak, setWithoutBreak] = useState(session.breakSkipped);
  const breakCheckboxId = useId();
  const breakHintId = useId();
  const [errors, setErrors] = useState<{ clockIn?: string; clockOut?: string; reason?: string }>({});
  const clockInRef = useRef<HTMLInputElement>(null);
  const clockOutRef = useRef<HTMLInputElement>(null);
  const reasonRef = useRef<HTMLInputElement>(null);
  const max = toLocalInput(new Date().toISOString());

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (correct.isPending) return;
    // Same rules as the API, checked first for a precise message
    const next: typeof errors = {};
    const times = clockIn &&
      clockOut && {
        clockIn: editedInstant(clockIn, session.clockIn),
        clockOut: editedInstant(clockOut, session.clockOut),
      };
    if (!clockIn) next.clockIn = 'Renseignez l’arrivée.';
    if (!clockOut) next.clockOut = 'Renseignez le départ.';
    if (times && Date.parse(times.clockOut) <= Date.parse(times.clockIn))
      next.clockOut = 'Le départ doit être après l’arrivée.';
    else if (times && Date.parse(times.clockOut) > Date.now())
      next.clockOut = 'Le départ ne peut pas être dans le futur.';
    if (!reason.trim()) next.reason = 'Indiquez le motif de la correction.';
    setErrors(next);
    // Focus the first invalid field so its error is read out (WCAG 3.3.1)
    if (next.clockIn) clockInRef.current?.focus();
    else if (next.clockOut) clockOutRef.current?.focus();
    else if (next.reason) reasonRef.current?.focus();
    // Any error stops it, so a future rule on a field cannot be forgotten here
    if (!times || Object.keys(next).length > 0) return;
    onSubmit(session, {
      ...times,
      reason,
      // Without a team break, there is nothing to answer
      ...(session.breakMinutes > 0 && { breakTaken: !withoutBreak }),
    });
  };

  return (
    <form id={id} className="team-correction" onSubmit={handleSubmit} noValidate>
      <RequiredFieldsNote />
      <div className="team-correction-times">
        <TextField
          ref={clockInRef}
          label="Arrivée"
          type="datetime-local"
          required
          max={max}
          value={clockIn}
          error={errors.clockIn}
          onChange={event => setClockIn(event.target.value)}
        />
        <TextField
          ref={clockOutRef}
          label="Départ"
          type="datetime-local"
          required
          max={max}
          value={clockOut}
          error={errors.clockOut}
          onChange={event => setClockOut(event.target.value)}
        />
      </div>
      {session.breakMinutes > 0 && (
        <div className="team-checkbox">
          <input
            id={breakCheckboxId}
            type="checkbox"
            checked={withoutBreak}
            aria-describedby={breakHintId}
            onChange={event => setWithoutBreak(event.target.checked)}
          />
          <div>
            <label htmlFor={breakCheckboxId}>
              Journée travaillée sans pause : ne pas déduire la pause de{' '}
              {formatDuration(session.breakMinutes)}
            </label>
            <p id={breakHintId} className="field-hint">
              Utile seulement pour une journée de plus de 6 h pointée en une fois.
            </p>
          </div>
        </div>
      )}
      <TextField
        ref={reasonRef}
        label="Motif"
        hint="Enregistré avec la session."
        required
        maxLength={MAX_REASON_LENGTH}
        error={errors.reason}
        value={reason}
        onChange={event => setReason(event.target.value)}
      />
      <Alert tone="error">
        {correct.isError &&
          correct.variables.session.id === session.id &&
          correctionError(correct.error)}
      </Alert>
      <div className="team-correction-actions">
        <Button type="submit" loading={correct.isPending}>
          Enregistrer la correction
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Annuler
        </Button>
      </div>
    </form>
  );
}

function SessionItem({
  session,
  open,
  setOpenId,
  correct,
  onSubmit,
}: {
  session: TeamSession;
  open: boolean;
  setOpenId: (id: string | null) => void;
  correct: CorrectionState;
  onSubmit: SubmitCorrection;
}) {
  const formId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  return (
    // Target of the banner links
    <li id={`session-${session.id}`} className="team-session" tabIndex={-1}>
      <div className="team-session-head">
        <span>{sessionLabel(session)}</span>
        <Button
          ref={toggleRef}
          variant="secondary"
          aria-expanded={open}
          aria-controls={open ? formId : undefined}
          onClick={() => setOpenId(open ? null : session.id)}
        >
          Corriger <span className="visually-hidden">la session de {fullName(session.user)}</span>
        </Button>
      </div>
      {open && (
        <CorrectionForm
          session={session}
          id={formId}
          correct={correct}
          onSubmit={onSubmit}
          onCancel={() => {
            setOpenId(null);
            toggleRef.current?.focus();
          }}
        />
      )}
    </li>
  );
}

function SessionsToCorrect({
  page,
  isError,
  retry,
  openId,
  setOpenId,
  correct,
  onSubmit,
  headingRef,
}: {
  page: Paginated<TeamSession> | undefined;
  isError: boolean;
  retry: () => void;
  openId: string | null;
  setOpenId: (id: string | null) => void;
  correct: CorrectionState;
  onSubmit: SubmitCorrection;
  headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const titleId = useId();
  const sessions = page?.data;
  const failed = correct.isError ? correct.variables.session : undefined;
  // Closed form, or session gone from the list: the form cannot show its error
  const orphanError =
    failed && !(failed.id === openId && sessions?.some(session => session.id === failed.id));

  let content;
  if (!page || !sessions) {
    content = !isError && (
      <p role="status" className="text-muted">
        Chargement des sessions…
      </p>
    );
  } else if (sessions.length === 0) {
    content = (
      <p className="text-muted">
        Aucune session à corriger sur les {ANOMALY_LOOKBACK_DAYS} derniers jours.
      </p>
    );
  } else {
    content = (
      <>
        {page.meta.total > sessions.length && (
          <p className="text-muted">
            Les {sessions.length} sessions les plus récentes sur {page.meta.total} sont affichées.
            Les suivantes apparaîtront au fil des corrections.
          </p>
        )}
        <ul className="team-sessions">
          {sessions.map(session => (
            <SessionItem
              key={session.id}
              session={session}
              open={openId === session.id}
              setOpenId={setOpenId}
              correct={correct}
              onSubmit={onSubmit}
            />
          ))}
        </ul>
      </>
    );
  }

  return (
    <section aria-labelledby={titleId} className="card team-section">
      <h2 id={titleId} ref={headingRef} tabIndex={-1}>
        Sessions à corriger
      </h2>
      <Alert tone="error">
        {orphanError && `Session de ${fullName(failed.user)} : ${correctionError(correct.error)}`}
      </Alert>
      {isError && (
        <LoadError
          message="Impossible de charger les sessions à corriger."
          hasData={Boolean(page)}
          onRetry={retry}
        />
      )}
      {content}
    </section>
  );
}

function TeamDashboard({
  teamId,
  preset,
  today,
  correct,
}: {
  teamId: string;
  preset: PeriodPreset;
  today: string;
  correct: CorrectionState;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const range = rangeFor(preset, parseDay(today));
  const lookback = lastDays(parseDay(today), ANOMALY_LOOKBACK_DAYS);
  const anomalies = useTeamAnomalies(teamId, lookback.from, lookback.to);

  const submitCorrection: SubmitCorrection = (session, correction) =>
    correct.mutate(
      { session, correction },
      {
        onSuccess: () => {
          // The session leaves the list: rescues its focus, but never takes it from elsewhere
          const item = document.getElementById(`session-${session.id}`);
          const focused = document.activeElement;
          // Safari does not focus a clicked button: the focus is then on the body
          const inForm = focused === document.body && item?.querySelector('form');
          if (item?.contains(focused) || inForm) headingRef.current?.focus();
          setOpenId(current => (current === session.id ? null : current));
        },
      }
    );

  const openSession = (id: string | null) => {
    if (id !== openId && !correct.isPending) correct.reset();
    setOpenId(id);
  };

  return (
    <>
      <AnomalyBanner page={anomalies.data} onOpen={openSession} />
      <Indicators
        teamId={teamId}
        from={range.from}
        to={range.to}
        preset={preset}
      />
      <SessionsToCorrect
        page={anomalies.data}
        isError={anomalies.isError}
        retry={() => anomalies.refetch()}
        openId={openId}
        setOpenId={openSession}
        correct={correct}
        onSubmit={submitCorrection}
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
  const showToast = useToast();
  const onPage = useRef(false);
  useEffect(() => {
    onPage.current = true;
    return () => {
      onPage.current = false;
    };
  }, []);
  // Held here: the form, or its whole team, can be gone before the answer
  const correct = useCorrectSession(
    session => showToast(`Session de ${fullName(session.user)} corrigée`),
    (session, error) => {
      // The page shows its own errors: the toast is for a user who has left it
      if (!onPage.current)
        showToast(`Session de ${fullName(session.user)} : ${correctionError(error)}`, 'error');
    }
  );

  const periodParam = searchParams.get(PERIOD_PARAM);
  const preset = isPeriodPreset(periodParam) ? periodParam : DEFAULT_TEAM_PERIOD;

  if (teams.isPending)
    return (
      <p role="status" className="card text-muted">
        Chargement de vos équipes…
      </p>
    );
  const loadError = teams.isError && (
    <div className="card">
      <LoadError
        message="Impossible de charger vos équipes."
        hasData={Boolean(teams.data)}
        onRetry={() => void teams.refetch()}
      />
    </div>
  );
  if (!teams.data) return loadError;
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
      {loadError}
      <div className="team-controls">
        <SelectField
          label="Équipe"
          value={team.id}
          options={teams.data.map(t => ({ value: t.id, label: t.name }))}
          onChange={event => {
            // An error already read does not follow to the next team
            if (!correct.isPending) correct.reset();
            update(TEAM_PARAM, event.target.value);
          }}
        />
        <PeriodPicker value={preset} onChange={next => update(PERIOD_PARAM, next)} />
      </div>
      {/* key: the open form belongs to one team */}
      <TeamDashboard
        key={team.id}
        teamId={team.id}
        preset={preset}
        today={today}
        correct={correct}
      />
    </div>
  );
}

export default TeamDashboardPage;
