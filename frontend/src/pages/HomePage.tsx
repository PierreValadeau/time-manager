import { SignInIcon, SignOutIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { useEffect, useId, useRef, useState } from 'react';
import { useCurrentUser } from '../auth/auth-context';
import { Alert, Button, useToast } from '../components/ui';
import { ApiError } from '../lib/api';
import {
  useCurrentSession,
  useDaySessions,
  useToggleClock,
  type Session,
  type ToggleBody,
} from '../lib/clocks';
import { formatDay, formatDuration, formatTime, localDay, useNow } from '../lib/time';
import './HomePage.css';

function greeting(now: Date): string {
  const hour = now.getHours();
  if (hour < 12) return 'Bonjour';
  if (hour < 18) return 'Bon après-midi';
  return 'Bonsoir';
}

const AUTO_BREAK_THRESHOLD_MINUTES = 6 * 60;

// Same rule as the summary of the backend: a finished day over 6 h clocked in one go,
// unless the employee answered they worked without a break
function autoBreakMinutes(sessions: Session[]): number {
  const [session] = sessions;
  const applies =
    sessions.length === 1 &&
    !session.breakSkipped &&
    (session.workedMinutes ?? 0) > AUTO_BREAK_THRESHOLD_MINUTES;
  return applies ? session.breakMinutes : 0;
}

// Clocking out after more than 6 h in one go: only the employee knows whether they took their break
function asksForBreak(open: Session, daySessions: Session[], now: Date): boolean {
  const minutes = Math.floor((now.getTime() - new Date(open.clockIn).getTime()) / 60_000);
  const onlySession = daySessions.length === 1 && daySessions[0].id === open.id;
  return open.breakMinutes > 0 && onlySession && minutes > AUTO_BREAK_THRESHOLD_MINUTES;
}

// Minutes worked over the day: closed sessions plus the running one; a forgotten clock-out counts for nothing
function workedMinutes(sessions: Session[], now: Date): number {
  return sessions.reduce((total, session) => {
    if (session.status === 'closed') return total + (session.workedMinutes ?? 0);
    if (session.status === 'open')
      return total + (now.getTime() - new Date(session.clockIn).getTime()) / 60_000;
    return total;
  }, -autoBreakMinutes(sessions));
}

function clockErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 409)
      return 'Un autre pointage était en cours. Votre statut a été actualisé, réessayez si besoin.';
    if (error.status === 403) return 'Votre compte ne permet pas de pointer.';
    if (error.status === 429) return 'Trop de requêtes. Réessayez dans quelques instants.';
  }
  return 'Pointage impossible pour le moment. Réessayez dans quelques instants.';
}

// Uses the server time, never the client one
function confirmationMessage(session: Session, body: ToggleBody | void): string {
  if (!session.clockOut) return `Arrivée enregistrée à ${formatTime(session.clockIn)}`;
  const departure = `Départ enregistré à ${formatTime(session.clockOut)}`;
  // Built from what the server stored, not from the answer sent
  const longDay =
    (session.workedMinutes ?? 0) > AUTO_BREAK_THRESHOLD_MINUTES && session.breakMinutes > 0;
  if (!body || !longDay) return departure;
  return session.breakSkipped
    ? `${departure}, journée sans pause`
    : `${departure}, pause de ${formatDuration(session.breakMinutes)} déduite`;
}

type DayEvent = {
  key: string;
  kind: 'in' | 'out' | 'missing';
  label: string;
  time: string | null;
  // Shown instead of the time when it is unknown
  placeholder?: string;
};

function dayEvents(sessions: Session[]): DayEvent[] {
  return sessions.flatMap((session): DayEvent[] => {
    const arrival: DayEvent = {
      key: `${session.id}-in`,
      kind: 'in',
      label: 'Arrivée',
      time: session.clockIn,
    };
    if (session.status === 'anomaly') {
      return [
        arrival,
        {
          key: `${session.id}-out`,
          kind: 'missing',
          label: 'Départ non pointé',
          time: null,
          placeholder: 'À corriger',
        },
      ];
    }
    if (!session.clockOut) {
      return [
        arrival,
        {
          key: `${session.id}-out`,
          kind: 'out',
          label: 'Départ',
          time: null,
          placeholder: 'En cours',
        },
      ];
    }
    return [
      arrival,
      { key: `${session.id}-out`, kind: 'out', label: 'Départ', time: session.clockOut },
    ];
  });
}

const EVENT_ICONS = { in: SignInIcon, out: SignOutIcon, missing: WarningCircleIcon };

function DayHistory({ day }: { day: string }) {
  const titleId = useId();
  const { data: sessions, isPending, isError } = useDaySessions(day);

  let content;
  if (isPending) {
    content = (
      <p role="status" className="text-muted">
        Chargement des pointages…
      </p>
    );
  } else if (isError) {
    content = <p className="text-muted">Impossible de charger les pointages du jour.</p>;
  } else if (sessions.length === 0) {
    content = <p className="text-muted">Aucun pointage aujourd’hui.</p>;
  } else {
    content = (
      <ol className="day-events">
        {dayEvents(sessions).map(({ key, kind, label, time, placeholder }) => {
          const EventIcon = EVENT_ICONS[kind];
          return (
            <li key={key} className="day-event">
              <EventIcon size={18} aria-hidden="true" className="day-event-icon" />
              <span className="day-event-label">{label}</span>
              {/* Without it NVDA reads "DépartEn cours": flex items get no space between them */}
              <span className="visually-hidden"> : </span>
              {time ? (
                <time className="day-event-time" dateTime={time}>
                  {formatTime(time)}
                </time>
              ) : (
                <span className="day-event-time">{placeholder}</span>
              )}
            </li>
          );
        })}
      </ol>
    );
  }

  return (
    <section className="card" aria-labelledby={titleId}>
      <h2 id={titleId}>Pointages du jour</h2>
      {content}
    </section>
  );
}

function ClockScreen({ firstName }: { firstName: string }) {
  const titleId = useId();
  const questionId = useId();
  const now = useNow();
  const day = localDay(now);
  const current = useCurrentSession();
  const { data: todaySessions = [] } = useDaySessions(day);
  const toggle = useToggleClock();
  const showToast = useToast();
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const clockButtonRef = useRef<HTMLButtonElement>(null);
  const questionRef = useRef<HTMLDivElement>(null);
  // POST /clocks is a toggle: a second click before the answer would clock in then out right away.
  // A ref, because the mutation state only re-renders after the second click may already be handled
  const inFlight = useRef(false);

  const session = current.data ?? null;
  const openSession = session?.status === 'open' ? session : null;
  const onDuty = openSession !== null;
  const forgotten = session?.status === 'anomaly' ? session : null;
  // A session started before midnight belongs to the day of its clock-in
  const sessionDay = openSession ? localDay(new Date(openSession.clockIn)) : day;
  const { data: sessionDaySessions = [], isPending: dayPending } = useDaySessions(sessionDay);

  useEffect(() => {
    if (asking) questionRef.current?.focus();
  }, [asking]);
  const autoBreak = autoBreakMinutes(todaySessions);
  const lastClockOut = todaySessions.findLast(s => s.status === 'closed')?.clockOut;

  const statusText = openSession
    ? `En poste depuis ${formatTime(openSession.clockIn)}`
    : lastClockOut
      ? `Hors poste · dernier départ ${formatTime(lastClockOut)}`
      : 'Pas encore pointé';

  const sendToggle = async (body: ToggleBody | void) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setError('');
    try {
      showToast(confirmationMessage(await toggle.mutateAsync(body), body));
    } catch (err) {
      setError(clockErrorMessage(err));
    } finally {
      inFlight.current = false;
      if (body) {
        setAsking(false);
        requestAnimationFrame(() => clockButtonRef.current?.focus());
      }
    }
  };

  const handleToggle = () => {
    if (openSession && asksForBreak(openSession, sessionDaySessions, new Date())) setAsking(true);
    else void sendToggle();
  };

  const cancelQuestion = () => {
    setAsking(false);
    requestAnimationFrame(() => clockButtonRef.current?.focus());
  };

  let action;
  if (current.isPending) {
    action = (
      <p role="status" className="text-muted">
        Chargement de votre pointage…
      </p>
    );
  } else if (current.isError) {
    action = (
      <Button variant="secondary" block onClick={() => current.refetch()}>
        Réessayer
      </Button>
    );
  } else if (asking && openSession) {
    action = (
      <div
        ref={questionRef}
        role="group"
        aria-labelledby={questionId}
        tabIndex={-1}
        className="break-question"
      >
        <p id={questionId}>
          Vous n’avez pas pointé de pause. Avez-vous pris votre pause de{' '}
          {formatDuration(openSession.breakMinutes)} ?
        </p>
        <Button block loading={toggle.isPending} onClick={() => sendToggle({ breakTaken: true })}>
          Oui, la déduire
        </Button>
        <Button
          block
          variant="secondary"
          loading={toggle.isPending}
          onClick={() => sendToggle({ breakTaken: false })}
        >
          Non, j’ai travaillé sans pause
        </Button>
        <Button block variant="ghost" loading={toggle.isPending} onClick={cancelQuestion}>
          Annuler
        </Button>
      </div>
    );
  } else {
    const ActionIcon = onDuty ? SignOutIcon : SignInIcon;
    action = (
      <Button
        ref={clockButtonRef}
        block
        className="clock-button"
        loading={toggle.isPending || (onDuty && dayPending)}
        onClick={handleToggle}
      >
        <ActionIcon size={32} aria-hidden="true" />
        {onDuty ? 'Pointer mon départ' : 'Pointer mon arrivée'}
      </Button>
    );
  }

  return (
    <div className="home-grid">
      <section
        className={onDuty ? 'clock-hero is-on-duty' : 'clock-hero'}
        aria-labelledby={titleId}
      >
        <h2 id={titleId} className="visually-hidden">
          Pointage
        </h2>
        {/* First in the DOM too, not only on screen: the reading and focus orders follow the visual one (WCAG 1.3.2, 2.4.3) */}
        <div className="clock-hero-actions">{action}</div>

        <div className="clock-hero-info">
          <p className="clock-status">
            <span className="clock-dot" aria-hidden="true" />
            {statusText}
          </p>
          <p className="clock-time">
            <time dateTime={now.toISOString()}>
              {formatTime(now)}
              <span className="clock-seconds">:{String(now.getSeconds()).padStart(2, '0')}</span>
            </time>
          </p>
          <p className="text-muted">
            {greeting(now)}, {firstName} — {formatDuration(workedMinutes(todaySessions, now))}{' '}
            travaillées aujourd’hui
            {autoBreak > 0 && ` (pause de ${formatDuration(autoBreak)} déduite)`}
          </p>
        </div>

        {/* Live regions kept mounted: only their content changes, so it gets announced */}
        <div className="clock-messages">
          <Alert tone="info">
            {forgotten &&
              `Votre départ du ${formatDay(forgotten.clockIn)} n’a pas été pointé. Pointez votre arrivée pour démarrer une nouvelle session : votre manager pourra corriger l’ancienne.`}
          </Alert>
          <Alert tone="error">
            {error ||
              (current.isError &&
                'Impossible de récupérer votre pointage. Réessayez dans quelques instants.')}
          </Alert>
        </div>
      </section>

      <DayHistory day={day} />
    </div>
  );
}

// The admin never clocks (POST /clocks refuses the role)
function AdminWelcome({ firstName }: { firstName: string }) {
  return (
    <section className="card">
      <p>Bonjour, {firstName}.</p>
      <p className="text-muted">Le pointage est réservé aux employés et aux managers.</p>
    </section>
  );
}

function HomePage() {
  const user = useCurrentUser();
  return user.role === 'admin' ? (
    <AdminWelcome firstName={user.firstName} />
  ) : (
    <ClockScreen firstName={user.firstName} />
  );
}

export default HomePage;
