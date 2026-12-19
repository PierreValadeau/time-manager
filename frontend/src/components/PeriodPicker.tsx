import { useId } from 'react';
import { PERIOD_PRESETS, type PeriodPreset } from '../lib/periods';
import './PeriodPicker.css';

// Radio group styled as segmented buttons: arrow keys move between presets
export default function PeriodPicker({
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
