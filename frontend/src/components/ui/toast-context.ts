import { createContext, useContext } from 'react';

export type ToastTone = 'success' | 'error';
export type ShowToast = (message: string, tone?: ToastTone) => void;

export const ToastContext = createContext<ShowToast | null>(null);

// Short confirmation after an action ("Arrivée enregistrée à 09:02"),
// or its failure once the page that could show it is gone
export function useToast(): ShowToast {
  const showToast = useContext(ToastContext);
  if (!showToast) {
    throw new Error('useToast must be used within a <ToastProvider>');
  }
  return showToast;
}
