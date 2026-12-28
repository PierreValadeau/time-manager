import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckCircleIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { ToastContext, type ToastTone } from './toast-context';

// Display duration from the prototype
export const TOAST_DURATION_MS = 2600;
// An error takes longer to read, and nothing else shows it
export const ERROR_TOAST_DURATION_MS = 8000;

function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string; tone: ToastTone } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const showToast = useCallback((message: string, tone: ToastTone = 'success') => {
    const show = () => {
      clearTimeout(timer.current);
      setToast({ message, tone });
      const duration = tone === 'error' ? ERROR_TOAST_DURATION_MS : TOAST_DURATION_MS;
      timer.current = setTimeout(() => setToast(null), duration);
    };
    // The page is inert behind a modal: a message added there would not be announced
    const dialog = document.querySelector('dialog[open]');
    if (dialog) dialog.addEventListener('close', show, { once: true });
    else show();
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  const ToneIcon = toast?.tone === 'error' ? WarningCircleIcon : CheckCircleIcon;

  return (
    <ToastContext value={showToast}>
      {children}
      {/* Live region always mounted: screen readers only announce what changes inside it */}
      <div className="toast-region" role="status">
        {toast && (
          <div className="toast">
            <ToneIcon size={18} aria-hidden="true" />
            {toast.message}
          </div>
        )}
      </div>
    </ToastContext>
  );
}

export default ToastProvider;
