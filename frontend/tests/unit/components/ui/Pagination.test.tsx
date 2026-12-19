import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Pagination } from '../../../../src/components/ui';
import { expectNoA11yViolations } from './axe';

const setup = (page: number, total: number) => {
  const onChange = vi.fn();
  const view = render(<Pagination label="Pages" page={page} limit={20} total={total} onChange={onChange} />);
  return { onChange, ...view };
};
const previous = () => screen.getByRole('button', { name: 'Précédent' });
const next = () => screen.getByRole('button', { name: 'Suivant' });

describe('Pagination', () => {
  it('is hidden when everything fits on one page', () => {
    expect(setup(1, 20).container).toBeEmptyDOMElement();
  });

  it('moves between pages and stops at both ends', async () => {
    const first = setup(1, 21);
    expect(screen.getByText('Page 1 sur 2')).toBeInTheDocument();
    expect(previous()).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(previous());
    expect(first.onChange).not.toHaveBeenCalled();
    await userEvent.click(next());
    expect(first.onChange).toHaveBeenCalledWith(2);
    await expectNoA11yViolations(first.container);
    first.unmount();

    const last = setup(2, 21);
    expect(next()).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(next());
    expect(last.onChange).not.toHaveBeenCalled();
    await userEvent.click(previous());
    expect(last.onChange).toHaveBeenCalledWith(1);
  });

  it('goes back to the last existing page when the current one is gone', async () => {
    const { onChange } = setup(5, 40);
    await userEvent.click(previous());
    expect(onChange).toHaveBeenCalledWith(2);
  });
});
