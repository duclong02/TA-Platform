'use client';
// TC-117: a browser drops the focus of a control that becomes natively disabled, so a keyboard user
// who pressed "Save" would start again at the top of the page. While such a control has the focus
// it is only `aria-disabled` (and ignores what is done to it); without the focus it is `disabled`.
import { useState, type ButtonHTMLAttributes } from 'react';

export function useHeldDisabled(unavailable: boolean) {
  const [held, setHeld] = useState(false);
  return {
    disabled: unavailable && !held,
    'aria-disabled': unavailable || undefined,
    onFocus: () => setHeld(true),
    onBlur: () => setHeld(false),
  };
}

export function ActionButton({
  unavailable,
  onClick,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled' | 'onFocus' | 'onBlur'> & {
  unavailable: boolean;
}) {
  const held = useHeldDisabled(unavailable);
  return (
    <button
      type="button"
      {...props}
      {...held}
      onClick={(e) => {
        // Also stops a submit button from submitting (by click or by Enter in a field).
        if (unavailable) e.preventDefault();
        else onClick?.(e);
      }}
    />
  );
}
