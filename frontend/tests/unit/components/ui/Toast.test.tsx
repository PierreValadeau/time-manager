import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, renderHook, screen } from '@testing-library/react';
import ToastProvider, { ERROR_TOAST_DURATION_MS, TOAST_DURATION_MS } from '../../../../src/components/ui/ToastProvider';
import { useToast } from '../../../../src/components/ui/toast-context';
import Button from '../../../../src/components/ui/Button';

function ClockButton() {
  const showToast = useToast();
  return <Button onClick={() => showToast('Arrivée enregistrée à 09:02')}>Pointer</Button>;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Toast', () => {
  it('announces the message in an already mounted live region, then clears it', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <ClockButton />
      </ToastProvider>,
    );

    const region = screen.getByRole('status');
    expect(region).toBeEmptyDOMElement();

    act(() => screen.getByRole('button').click());
    expect(region).toHaveTextContent('Arrivée enregistrée à 09:02');

    act(() => vi.advanceTimersByTime(TOAST_DURATION_MS));
    expect(region).toBeEmptyDOMElement();
  });

  it('restarts the timer when a new message arrives', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <ClockButton />
      </ToastProvider>,
    );

    act(() => screen.getByRole('button').click());
    act(() => vi.advanceTimersByTime(TOAST_DURATION_MS - 100));
    act(() => screen.getByRole('button').click());
    act(() => vi.advanceTimersByTime(200));
    expect(screen.getByRole('status')).toHaveTextContent('Arrivée enregistrée');
  });

  it('keeps an error longer than a confirmation', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useToast(), { wrapper: ToastProvider });
    act(() => result.current('La correction a échoué', 'error'));
    act(() => vi.advanceTimersByTime(TOAST_DURATION_MS));
    expect(screen.getByRole('status')).toHaveTextContent('La correction a échoué');
    act(() => vi.advanceTimersByTime(ERROR_TOAST_DURATION_MS));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('waits for an open modal to close: the page behind it is inert', () => {
    const dialog = document.body.appendChild(document.createElement('dialog'));
    dialog.showModal();
    const { result } = renderHook(() => useToast(), { wrapper: ToastProvider });
    act(() => result.current('Équipe supprimée'));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    dialog.remove();
    act(() => void dialog.dispatchEvent(new Event('close')));
    expect(screen.getByRole('status')).toHaveTextContent('Équipe supprimée');
  });

  it('shows only the last message requested behind a modal, once, for its full duration', async () => {
    vi.useFakeTimers();
    const dialog = document.body.appendChild(document.createElement('dialog'));
    dialog.showModal();
    const { result } = renderHook(() => useToast(), { wrapper: ToastProvider });
    act(() => result.current('Premier message'));
    act(() => result.current('Second message'));
    act(() => vi.advanceTimersByTime(TOAST_DURATION_MS));
    await act(async () => dialog.close());
    expect(screen.getByRole('status')).toHaveTextContent(/^Second message$/);
    act(() => vi.advanceTimersByTime(TOAST_DURATION_MS - 1));
    expect(screen.getByRole('status')).not.toBeEmptyDOMElement();
    act(() => vi.advanceTimersByTime(1));

    dialog.showModal();
    await act(async () => dialog.close());
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    dialog.remove();
  });

  it('throws when used outside the provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderHook(() => useToast())).toThrow('ToastProvider');
  });
});
