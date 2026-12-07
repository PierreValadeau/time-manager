import { WarningCircleIcon } from '@phosphor-icons/react';
import { useId } from 'react';
import { useSearchParams } from 'react-router';
import { Alert, BarChart, Button, ProgressMeter, Table, type TableColumn } from '../components/ui';
import { DAILY_GOAL_MINUTES, WEEKLY_GOAL_MINUTES } from '../lib/goals';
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

function chartSummary(rows: DayRow[]): string {
  const worked = rows.filter(row => row.sessions > 0);
  const total = worked.reduce((sum, row) => sum + row.workedMinutes, 0);
  const above = worked.filter(row => row.workedMinutes > DAILY_GOAL_MINUTES).length;
  return (
    `Total ${formatDuration(total)} sur ${plural(worked.length, 'jour travaillé', 'jours travaillés')}, ` +
    `objectif ${formatDuration(DAILY_GOAL_MINUTES)} par jour, ${plural(above, 'jour')} au-dessus.`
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
    render: row => (row.status === 'open' ? 'En cours' : EMPTY),
  },
];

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
    content = <p className="text-muted">Chargement de votre progression…</p>;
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
    content = (
      <div className="my-hours-progress">
        <div className="card">
          <ProgressMeter
            label="Aujourd’hui"
            value={todayMinutes}
            goal={DAILY_GOAL_MINUTES}
            formatValue={formatDuration}
          />
        </div>
        <div className="card">
          <ProgressMeter
            label="Cette semaine"
            value={data.totalMinutes}
            goal={WEEKLY_GOAL_MINUTES}
            formatValue={formatDuration}
          />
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

function PeriodPicker({
  value,
  onChange,
}: {
  value: PeriodPreset;
  onChange: (preset: PeriodPreset) => void;
}) {
  const name = useId();
  return (
    <fieldset className="period-picker">
      <legend className="period-picker-legend">Période</legend>
      <div className="period-picker-options">
        {PERIOD_PRESETS.map(preset => (
          <label key={preset.value} className="period-picker-option">
            <input
              type="radio"
              name={name}
              className="visually-hidden"
              value={preset.value}
              checked={preset.value === value}
              onChange={() => onChange(preset.value)}
            />
            {preset.label}
          </label>
        ))}
      </div>
    </fieldset>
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
  } else if (data && data.periods.length > 0) {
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
            targetLabel={`Objectif ${formatDuration(DAILY_GOAL_MINUTES)}`}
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
        </section>
      </div>
    );
  }

  return (
    <>
      <div className="my-hours-status" role="status">
        {message && <p className="card text-muted">{message}</p>}
      </div>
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
