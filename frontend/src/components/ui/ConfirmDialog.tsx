import { useId, useLayoutEffect, useRef, type ReactNode, type SyntheticEvent } from 'react';
import Alert from './Alert';
import Button from './Button';
import './ConfirmDialog.css';

export type ConfirmDialogProps = {
  title: ReactNode;
  // Consequences of the action, read with the title
  children: ReactNode;
  confirmLabel: string;
  // Request running: the dialog can no longer be closed, which would not stop it
  loading?: boolean;
  error?: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
};

// Open while mounted: <dialog> brings the focus, the inert page and Escape.
// Toasts are inert behind it: show the errors with the error prop
function ConfirmDialog({ title, children, confirmLabel, loading = false, error, onConfirm, onClose }: ConfirmDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  // Layout effect: its cleanup runs before the removal, when close() can still give the focus back
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const handleCancel = (event: SyntheticEvent) => {
    event.preventDefault();
    if (!loading) onClose();
  };

  // Without closedby support, the browser can close it alone. In StrictMode, close arrives once reopened
  const handleNativeClose = (event: SyntheticEvent<HTMLDialogElement>) => {
    if (!event.currentTarget.open) onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="confirm-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      // Chrome closes the dialog on repeated Escape, even when cancel is prevented
      closedby={loading ? 'none' : undefined}
      onCancel={handleCancel}
      onClose={handleNativeClose}
    >
      <h2 id={titleId}>{title}</h2>
      <p id={descriptionId}>{children}</p>
      <Alert tone="error">{error}</Alert>
      <div className="confirm-dialog-actions">
        {/* First, so that showModal() focuses it: Enter pressed too fast deletes nothing */}
        <Button variant="secondary" aria-disabled={loading} onClick={onClose}>
          Annuler
        </Button>
        <Button loading={loading} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}

export default ConfirmDialog;
