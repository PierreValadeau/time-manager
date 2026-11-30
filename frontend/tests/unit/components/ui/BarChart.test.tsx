import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import BarChart, { type Bar } from '../../../../src/components/ui/BarChart';
import { formatDuration } from '../../../../src/lib/time';
import { expectNoA11yViolations } from './axe';

const bars = (values: number[]): Bar[] => values.map((value, i) => ({ key: `d${i}`, label: `J${i + 1}`, value }));

const chart = (values: number[], target?: number) =>
  render(
    <BarChart
      title="Heures par jour"
      bars={bars(values)}
      target={target}
      targetLabel="Objectif 7h00"
      formatValue={formatDuration}
      summary="Total 15h00 sur 2 jours"
    />,
  );

describe('BarChart', () => {
  it('names the figure and gives its text alternative as the caption', async () => {
    const { container } = chart([480, 420, 0], 420);

    const figure = screen.getByRole('figure', { name: 'Heures par jour' });
    expect(figure.querySelector('figcaption')).toHaveTextContent('Total 15h00 sur 2 jours');
    await expectNoA11yViolations(container);
  });

  it('hides the plot from screen readers', () => {
    chart([480, 420], 420);

    expect(screen.getAllByTestId('bar')[0].closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('draws one bar per value, with its label and value', () => {
    chart([480, 420, 0], 420);

    expect(screen.getAllByTestId('bar')).toHaveLength(3);
    expect(screen.getByText('J3')).toBeInTheDocument();
    expect(screen.getByText('8h00')).toBeInTheDocument();
    // An empty day gets no value label
    expect(screen.queryByText('0h00')).not.toBeInTheDocument();
  });

  it('scales bars and target line on the same axis', () => {
    chart([480, 240], 420);

    const [high, low] = screen.getAllByTestId('bar').map((bar) => (bar.firstElementChild as HTMLElement).style.height);
    expect(parseFloat(high)).toBeCloseTo(2 * parseFloat(low));
    const target = screen.getByTestId('bar-chart-target');
    expect(parseFloat(target.style.bottom)).toBeCloseTo((parseFloat(high) * 420) / 480);
  });

  it('explains the target line in a legend under the plot', () => {
    chart([480], 420);

    const legend = screen.getByText('Objectif 7h00');
    expect(legend.closest('[aria-hidden="true"]')).toBeNull();
    expect(legend.querySelector('.bar-chart-legend-swatch')).toHaveAttribute('aria-hidden', 'true');
  });

  it('draws no target line without a target', () => {
    chart([480]);

    expect(screen.queryByTestId('bar-chart-target')).not.toBeInTheDocument();
    expect(screen.queryByText(/Objectif/)).not.toBeInTheDocument();
  });

  it('drops the value labels when the bars are many', () => {
    const { container } = chart(Array.from({ length: 31 }, () => 420), 420);

    expect(container.querySelector('figure')).toHaveClass('is-dense');
  });
});
