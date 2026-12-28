import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ConfirmDialog, { type ConfirmDialogProps } from '../../../../src/components/ui/ConfirmDialog';
import { expectNoA11yViolations } from './axe';

// The focus, the inert page and the real Escape key are tested in e2e/dialog.spec.ts

function setup(props: Partial<ConfirmDialogProps> = {}) {
  const onConfirm = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <StrictMode>
      <ConfirmDialog
        title="Supprimer l’équipe ?"
        confirmLabel="Confirmer la suppression"
        onConfirm={onConfirm}
        onClose={onClose}
        {...props}
      >
        Cette action est irréversible.
      </ConfirmDialog>
    </StrictMode>,
  );
  return { ...view, onConfirm, onClose, dialog: screen.getByRole<HTMLDialogElement>('dialog') };
}

const button = (name: string) => screen.getByRole('button', { name });

describe('ConfirmDialog', () => {
  it('opens as a modal named by its title and described by its text', async () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal');
    const { container, dialog } = setup();
    expect(showModal).toHaveBeenCalled();
    showModal.mockRestore();
    expect(dialog).toHaveAttribute('aria-labelledby', screen.getByRole('heading', { level: 2 }).id);
    expect(dialog).toHaveAccessibleName('Supprimer l’équipe ?');
    expect(dialog).toHaveAccessibleDescription('Cette action est irréversible.');
    await expectNoA11yViolations(container);
  });

  it('stays open in StrictMode, which closes then reopens it', async () => {
    const { dialog, onClose } = setup();
    await act(async () => {});
    expect(dialog.open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('confirms and cancels with its buttons', async () => {
    const { onConfirm, onClose } = setup();
    await userEvent.click(button('Confirmer la suppression'));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(button('Annuler'));
    expect(onClose).toHaveBeenCalledOnce();
  });

  // The browser turns Escape into a cancel event
  it.each([
    [false, 1],
    [true, 0],
  ])('leaves the closing to the parent on Escape (loading: %s)', (loading, times) => {
    const { dialog, onClose } = setup({ loading });
    const cancel = createEvent('cancel', dialog, { cancelable: true });
    fireEvent(dialog, cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(times);
  });

  it('tells the parent when the browser closes it alone', async () => {
    const { dialog, onClose } = setup({ loading: true });
    await act(async () => {});
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => dialog.close());
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('blocks both buttons while the request runs', async () => {
    const { dialog, onConfirm, onClose } = setup({ loading: true });
    expect(dialog).toHaveAttribute('closedby', 'none');
    expect(button('Confirmer la suppression')).toHaveAttribute('aria-busy', 'true');
    expect(button('Annuler')).toHaveAttribute('aria-disabled', 'true');
    expect(button('Annuler')).not.toHaveAttribute('aria-busy');
    await userEvent.click(button('Confirmer la suppression'));
    await userEvent.click(button('Annuler'));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows the error inside the dialog', async () => {
    const { container, dialog } = setup({ error: 'La suppression a échoué.' });
    expect(dialog).toContainElement(screen.getByRole('alert'));
    expect(screen.getByRole('alert')).toHaveTextContent('La suppression a échoué.');
    await expectNoA11yViolations(container);
  });
});
