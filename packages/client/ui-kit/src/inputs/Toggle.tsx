import { type InputHTMLAttributes, type JSX } from 'react';
import { Check } from '../icons';
import { cn } from '../utils/cn';

interface ToggleProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'checked' | 'onChange'
> {
  checked: boolean;
  /** Selected values disagree. The next activation resolves the batch to on. */
  mixed?: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
}

/**
 * Panel boolean toggle, a themed checkbox that reads exactly like the rest of
 * the property panel: a square as big as the fields' icons (14px), raised like
 * a field when off, and black with a check when on, as a switch is (white with a
 * dark check on a dark panel).
 * The browser's own checkboxes are drawn the same way (`--app-check-*`).
 * Built on a real (overlaid, transparent) `<input type="checkbox">` so it keeps
 * native checkbox semantics: `role="checkbox"`,
 * a readable `.checked`, keyboard/label toggling, and any forwarded `aria-*`
 * (spread via `...rest`, so callers pass `aria-label` for an accessible name).
 * The single boolean control across every panel surface: no raw checkboxes.
 */
export function Toggle({
  checked,
  mixed = false,
  onChange,
  className,
  disabled,
  ...rest
}: ToggleProps): JSX.Element {
  return (
    <label
      className={cn(
        'relative inline-flex size-3.5 shrink-0 items-center justify-center rounded-[4px] text-[var(--app-check-mark)] shadow-[var(--app-control-shadow)] has-focus-visible:ring-2 has-focus-visible:ring-foreground/30',
        disabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer',
        checked
          ? '[background:var(--app-check-bg)]'
          : 'bg-[var(--app-field-bg)]',
        className,
      )}
    >
      <input
        {...rest}
        ref={(input) => {
          if (input) input.indeterminate = mixed;
        }}
        type='checkbox'
        checked={checked}
        aria-checked={mixed ? 'mixed' : checked}
        disabled={disabled}
        onChange={(e) => onChange(mixed || e.target.checked)}
        className='absolute inset-0 m-0 cursor-pointer opacity-0 disabled:cursor-not-allowed'
      />
      {mixed ? (
        <span className='pointer-events-none h-[1.5px] w-1.5 rounded-full bg-foreground-muted' />
      ) : (
        checked && (
          <Check size={10} strokeWidth={2.5} className='pointer-events-none' />
        )
      )}
    </label>
  );
}
