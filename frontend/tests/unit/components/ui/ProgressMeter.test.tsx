import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import ProgressMeter from '../../../../src/components/ui/ProgressMeter';
import { formatDuration } from '../../../../src/lib/time';
import { expectNoA11yViolations } from './axe';

const meter = (value: number) =>
  render(<ProgressMeter label="Aujourd’hui" value={value} goal={420} formatValue={formatDuration} />);

const fill = (bar: HTMLElement) => bar.firstElementChild as HTMLElement;

describe('ProgressMeter', () => {
  it('exposes the progress to assistive technologies', async () => {
    const { container } = meter(312);

    const bar = screen.getByRole('progressbar', { name: 'Aujourd’hui' });
    expect(bar).toHaveAttribute('aria-valuemin', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '420');
    expect(bar).toHaveAttribute('aria-valuenow', '312');
    expect(bar).toHaveAttribute('aria-valuetext', '5h12 sur 7h00');
    expect(bar).toHaveAccessibleDescription("Encore 1h48 pour atteindre l'objectif");
    expect(fill(bar).style.width).toBe(`${(312 / 420) * 100}%`);
    await expectNoA11yViolations(container);
  });

  it('caps the bar at 100 % and shows the overtime in text', () => {
    meter(465);

    const bar = screen.getByRole('progressbar');
    expect(fill(bar).style.width).toBe('100%');
    expect(bar).toHaveAttribute('aria-valuenow', '420');
    expect(bar).toHaveAttribute('aria-valuetext', '7h45 sur 7h00');
    expect(screen.getByText("+0h45 au-delà de l'objectif")).toBeInTheDocument();
  });

  it('says when the goal is reached exactly', () => {
    meter(420);

    expect(screen.getByText('Objectif atteint')).toBeInTheDocument();
  });
});
