'use client';
// One modal <dialog>: shown modally on mount (the browser keeps the focus inside), and on close the
// focus goes back to the control that opens it (T-075, TC-117). That control is named by the caller:
// Safari does not focus a button that is clicked, so "what had the focus" is not enough.
import { useEffect, useRef, type RefObject } from 'react';

export function useModalDialog(returnTo: RefObject<HTMLElement | null>) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    const back = returnTo.current;
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      // jsdom has no showModal.
      dialog.setAttribute('open', '');
    }
    return () => {
      if (typeof dialog.close === 'function' && dialog.open) dialog.close();
      // The dialog is out of the page by now, so the rest of the page is no longer inert.
      back?.focus();
    };
  }, [returnTo]);

  return ref;
}
