import { useId } from 'react';
import './ProgressMeter.css';

export type ProgressMeterProps = {
  label: string;
  value: number;
  goal: number;
  formatValue: (value: number) => string;
};

// The bar stops at 100 %, the text shows the overtime
function ProgressMeter({ label, value, goal, formatValue }: ProgressMeterProps) {
  const labelId = useId();
  const statusId = useId();
  const ratio = goal > 0 ? Math.min(value / goal, 1) : 1;
  const overtime = value - goal;
  const status =
    overtime > 0
      ? `+${formatValue(overtime)} au-delà de l'objectif`
      : overtime === 0
        ? 'Objectif atteint'
        : `Encore ${formatValue(-overtime)} pour atteindre l'objectif`;

  return (
    <div className="progress-meter">
      <p id={labelId} className="card-kicker">
        {label}
      </p>
      <p className="progress-meter-value">
        {formatValue(value)}
        <span className="progress-meter-goal"> / {formatValue(goal)}</span>
      </p>
      <div
        role="progressbar"
        className="progress-meter-track"
        aria-labelledby={labelId}
        aria-describedby={statusId}
        aria-valuemin={0}
        aria-valuemax={goal}
        // Must stay within min and max: aria-valuetext gives the overtime
        aria-valuenow={Math.min(value, goal)}
        aria-valuetext={`${formatValue(value)} sur ${formatValue(goal)}`}
      >
        <div className="progress-meter-fill" style={{ width: `${ratio * 100}%` }} />
      </div>
      <p id={statusId} className="progress-meter-status">
        {status}
      </p>
    </div>
  );
}

export default ProgressMeter;
