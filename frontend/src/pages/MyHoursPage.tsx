import { WarningCircleIcon } from '@phosphor-icons/react';
import { useId } from 'react';
import { useSearchParams } from 'react-router';
import PeriodPicker from '../components/PeriodPicker';
import { Alert, BarChart, Button, ProgressMeter, Table, type TableColumn } from '../components/ui';
import { DAILY_GOAL_MINUTES, weeklyGoal } from '../lib/goals';
import {
  ANOMALY_LOOKBACK_DAYS,
  DEFAULT_PERIOD,
  PERIOD_PRESETS,
  appDay,
  daysBetween,
  isPeriodPreset,
  lastDays,
  parseDay,
  rangeFor,
  weekRange,
  type DateRange,
  type PeriodPreset,
} from '../lib/periods';
import {
  DAY_OFF_LABELS,
  fillDays,
  pauseMinutes,
  useAnomalyCount,
  useHoursSummary,
  type DayRow,
} from '../lib/summary';
import { formatDuration, formatTime, useNow } from '../lib/time';
import './MyHoursPage.css';

const PERIOD_PARAM = 'periode';
const EMPTY = '-';

const rowDayFormat = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const barDayFormat = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric' });

function barLabel(day: string, dayCount: number): string {
  const date = parseDay(day);
  return dayCount <= 7 ? barDayFormat.format(date) : String(date.getDate());
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count > 1 ? pluralForm : singular}`;
}

// The line is drawn over every day, days off included
const goalText = (rows: DayRow[]) =>
  `${formatDuration(DAILY_GOAL_MINUTES)} par jour${rows.some(row => row.off) ? ', hors congés et jours fériés' : ''}`;

function chartSummary(rows: DayRow[]): string {
  const worked = rows.filter(row => row.sessions > 0);
  const total = worked.reduce((sum, row) => sum + row.workedMinutes, 0);
  const above = worked.filter(row => row.workedMinutes > DAILY_GOAL_MINUTES).length;
  return (
    `Total ${formatDuration(total)} sur ${plural(worked.length, 'jour travaillé', 'jours travaillés')}, ` +
    `objectif ${goalText(rows)}, ${plural(above, 'jour')} au-dessus.`
  );
}

// Named after the data shown: the previous period stays on screen while the next one loads
function periodLabel(preset: PeriodPreset, shown: DateRange, now: Date): string {
  const matches = (value: PeriodPreset) => {
    const range = rangeFor(value, now);
    return range.from === shown.from && range.to === shown.to;
  };
  const match = matches(preset) ? preset : PERIOD_PRESETS.find(p => matches(p.value))?.value;
  const label = PERIOD_PRESETS.find(p => p.value === match)?.label.toLowerCase();
  return (
    label ??
    `du ${rowDayFormat.format(parseDay(shown.from))} au ${rowDayFormat.format(parseDay(shown.to))}`
  );
}

function anomalyMessage(count: number): string {
  const days = `sur les ${ANOMALY_LOOKBACK_DAYS} derniers jours`;
  return count > 1
    ? `${count} sessions sans départ pointé ${days}, non comptées. Votre manager doit les corriger.`
    : `1 session sans départ pointé ${days}, non comptée. Votre manager doit la corriger.`;
}

const COLUMNS: TableColumn<DayRow>[] = [
  {
    key: 'day',
    header: 'Jour',
    render: row => <time dateTime={row.day}>{rowDayFormat.format(parseDay(row.day))}</time>,
  },
  {
    key: 'in',
    header: 'Arrivée',
    render: row => (row.firstClockIn ? formatTime(row.firstClockIn) : EMPTY),
  },
  {
    key: 'out',
    header: 'Départ',
    // Statut is hidden on mobile
    render: row =>
      row.status === 'open' ? 'En cours' : row.lastClockOut ? formatTime(row.lastClockOut) : EMPTY,
  },
  {
    key: 'pause',
    header: 'Pause',
    secondary: true,
    render: row => {
      if (row.breakSkipped) return 'Sans pause';
      if (row.autoBreakMinutes > 0) return `${formatDuration(row.autoBreakMinutes)} (auto)`;
      const pause = pauseMinutes(row);
      return pause === null ? EMPTY : formatDuration(pause);
    },
  },
  {
    key: 'total',
    header: 'Total',
    align: 'end',
    render: row => (row.sessions > 0 ? formatDuration(row.workedMinutes) : EMPTY),
  },
  {
    key: 'status',
    header: 'Statut',
    secondary: true,
    render: row => (row.status === 'open' ? 'En cours' : row.off ? DAY_OFF_LABELS[row.off] : EMPTY),
  },
];

// Leave or public holiday: hours may still be clocked, but nothing is expected
function NoGoal({ label, minutes, reason }: { label: string; minutes: number; reason: string }) {
  return (
    <div className="progress-meter">
      <p className="card-kicker">{label}</p>
      <p className="progress-meter-value">{formatDuration(minutes)}</p>
      <p className="progress-meter-status">{reason} : pas d’objectif</p>
    </div>
  );
}

function Progress({ today }: { today: string }) {
  const titleId = useId();
  const week = weekRange(parseDay(today));
  const { data, isPending, isPlaceholderData, isError, refetch } = useHoursSummary(
    week.from,
    week.to
  );

  let content;
  // Right after midnight on Monday, the placeholder is last week's summary
  if (isPending || isPlaceholderData) {
    content = (
      <p role="status" className="text-muted">
        Chargement de votre progression…
      </p>
    );
  } else if (isError) {
    content = (
      <div className="my-hours-error">
        <Alert tone="error">Impossible de charger votre progression.</Alert>
        <Button variant="secondary" onClick={() => refetch()}>
          Réessayer
        </Button>
      </div>
    );
  } else {
    const todayMinutes = data.periods.find(period => period.period === today)?.workedMinutes ?? 0;
    const todayOff = data.daysOff.find(({ day }) => day === today);
    const weekGoal = weeklyGoal(data.daysOff.length);
    content = (
      <div className="my-hours-progress">
        <div className="card">
          {todayOff ? (
            <NoGoal
              label="Aujourd’hui"
              minutes={todayMinutes}
              reason={DAY_OFF_LABELS[todayOff.reason]}
            />
          ) : (
            <ProgressMeter
              label="Aujourd’hui"
              value={todayMinutes}
              goal={DAILY_GOAL_MINUTES}
              formatValue={formatDuration}
            />
          )}
        </div>
        <div className="card">
          {weekGoal === 0 ? (
            <NoGoal label="Cette semaine" minutes={data.totalMinutes} reason="Semaine non travaillée" />
          ) : (
            <ProgressMeter
              label="Cette semaine"
              value={data.totalMinutes}
              goal={weekGoal}
              formatValue={formatDuration}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <section aria-labelledby={titleId}>
      <h2 id={titleId} className="visually-hidden">
        Progression
      </h2>
      {content}
    </section>
  );
}

function PeriodDetail({ preset, today }: { preset: PeriodPreset; today: string }) {
  const chartTitleId = useId();
  const tableTitleId = useId();
  const now = parseDay(today);
  const range = rangeFor(preset, now);
  const { data, isPending, isError, isPlaceholderData, refetch } = useHoursSummary(
    range.from,
    range.to
  );

  let message = '';
  if (isPending) message = 'Chargement de vos heures…';
  else if (!isError && data.periods.length === 0) message = 'Aucun pointage sur cette période.';

  // Emptied while a new period loads, so its arrival is announced (WCAG 4.1.3)
  const shownPeriod =
    data && !isError && !isPlaceholderData && data.periods.length > 0
      ? `Heures affichées : ${periodLabel(preset, data, now)}`
      : '';

  let content = null;
  if (isError) {
    content = (
      <div className="card my-hours-error">
        <Alert tone="error">Impossible de charger vos heures sur cette période.</Alert>
        <Button variant="secondary" onClick={() => refetch()}>
          Réessayer
        </Button>
      </div>
    );
  } else if (data && (data.periods.length > 0 || data.daysOff.length > 0)) {
    const days = daysBetween(data.from, data.to);
    const rows = fillDays(data, days);
    const label = periodLabel(preset, data, now);
    content = (
      <div className="my-hours-detail" aria-busy={isPlaceholderData}>
        <section className="card" aria-labelledby={chartTitleId}>
          <h2 id={chartTitleId}>Heures par jour</h2>
          <BarChart
            title={`Heures par jour, ${label}`}
            bars={rows.map(row => ({
              key: row.day,
              label: barLabel(row.day, days.length),
              value: row.workedMinutes,
            }))}
            target={DAILY_GOAL_MINUTES}
            targetLabel={
              rows.some(row => row.off)
                ? `Objectif ${goalText(rows)}`
                : `Objectif ${formatDuration(DAILY_GOAL_MINUTES)}`
            }
            formatValue={formatDuration}
            summary={chartSummary(rows)}
          />
        </section>

        <section className="card" aria-labelledby={tableTitleId}>
          <h2 id={tableTitleId}>Détail par jour</h2>
          <Table
            caption={`Détail par jour, ${label}`}
            columns={COLUMNS}
            // No rows for days to come
            rows={rows.filter(row => row.day <= today)}
            getRowKey={row => row.day}
          />
          {rows.some(row => row.autoBreakMinutes > 0) && (
            <p className="field-hint">
              Journée de plus de 6 h sans pause pointée : la pause de votre équipe est déduite,
              sauf si vous avez déclaré ne pas l’avoir prise.
            </p>
          )}
        </section>
      </div>
    );
  }

  return (
    <>
      <div className="my-hours-status" role="status">
        {message && <p className="card text-muted">{message}</p>}
      </div>
      <p className="visually-hidden" role="status">
        {shownPeriod}
      </p>
      {content}
    </>
  );
}

function MyHoursPage() {
  // Rolls the dates over at midnight
  const today = appDay(useNow(60_000));
  const [searchParams, setSearchParams] = useSearchParams();
  const param = searchParams.get(PERIOD_PARAM);
  const preset = isPeriodPreset(param) ? param : DEFAULT_PERIOD;
  const lookback = lastDays(parseDay(today), ANOMALY_LOOKBACK_DAYS);
  const { data: anomalies = 0 } = useAnomalyCount(lookback.from, lookback.to);

  const handlePeriodChange = (next: PeriodPreset) =>
    setSearchParams({ [PERIOD_PARAM]: next }, { preventScrollReset: true });

  return (
    <div className="my-hours">
      <Progress today={today} />
      <div className="my-hours-alert">
        <Alert tone="info" icon={WarningCircleIcon}>
          {anomalies > 0 && anomalyMessage(anomalies)}
        </Alert>
      </div>
      <PeriodPicker value={preset} onChange={handlePeriodChange} />
      <PeriodDetail preset={preset} today={today} />
    </div>
  );
}

export default MyHoursPage;
