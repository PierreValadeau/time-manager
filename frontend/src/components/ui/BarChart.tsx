import type { CSSProperties } from 'react';
import './BarChart.css';

export type Bar = { key: string; label: string; value: number };

export type BarChartProps = {
  bars: Bar[];
  target?: number;
  targetLabel?: string;
  formatValue: (value: number) => string;
  title: string;
  // Text alternative, shown as caption
  summary: string;
};

const MAX_LABELLED_BARS = 14;

// Plot hidden from screen readers: the caption and a table carry the data
function BarChart({ bars, target, targetLabel, formatValue, title, summary }: BarChartProps) {
  const scale = Math.max(...bars.map(bar => bar.value), target ?? 0, 1) * 1.15;
  const dense = bars.length > MAX_LABELLED_BARS;
  const percent = (value: number) => `${(value / scale) * 100}%`;

  return (
    <figure className={dense ? 'bar-chart is-dense' : 'bar-chart'} aria-label={title}>
      <div
        className="bar-chart-plot"
        aria-hidden="true"
        style={{ '--bar-count': bars.length } as CSSProperties}
      >
        <div className="bar-chart-area">
          {bars.map(bar => (
            <div key={bar.key} className="bar-chart-column" data-testid="bar">
              <div className="bar-chart-bar" style={{ height: percent(bar.value) }}>
                {bar.value > 0 && <span className="bar-chart-value">{formatValue(bar.value)}</span>}
              </div>
            </div>
          ))}
          {target !== undefined && (
            <div
              className="bar-chart-target"
              data-testid="bar-chart-target"
              style={{ bottom: percent(target) }}
            />
          )}
        </div>
        <div className="bar-chart-labels">
          {bars.map(bar => (
            <span key={bar.key} className="bar-chart-label">
              {bar.label}
            </span>
          ))}
        </div>
      </div>
      {target !== undefined && (
        <p className="bar-chart-legend">
          <span className="bar-chart-legend-swatch" aria-hidden="true" />
          {targetLabel ?? formatValue(target)}
        </p>
      )}
      <figcaption className="bar-chart-summary">{summary}</figcaption>
    </figure>
  );
}

export default BarChart;
