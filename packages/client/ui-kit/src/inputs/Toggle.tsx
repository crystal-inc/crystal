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
  /** Opt into a black checked state in light mode. */
  checkedColor?: 'primary' | 'black';
  className?: string;
}

/**
 * Panel boolean toggle — a themed checkbox that reads exactly like the rest of
 * the property panel: a subtle {@link `--panel-input-bg`} square when off, the
 * primary accent (or an opted-in black fill) + a check when on in light mode.
 * In dark mode, the input surface stays constant and the check shows state.
 * Built on a real (overlaid, transparent) `<input type="checkbox">` so it keeps
 * native checkbox semantics: `role="checkbox"`,
 * a readable `.checked`, keyboard/label toggling, and any forwarded `aria-*`
 * (spread via `...rest`, so callers pass `aria-label` for an accessible name).
 * The single boolean control across every panel surface — no raw checkboxes.
 */
export function Toggle({
  checked,
  mixed = false,
  onChange,
  checkedColor = 'primary',
  className,
  disabled,
  ...rest
}: ToggleProps): JSX.Element {
  return (
    <label
      className={cn(
        'relative inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors dark:border-border dark:bg-[var(--panel-input-bg)]',
        disabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer',
        checked
          ? checkedColor === 'black'
            ? 'border-black bg-black text-white'
            : 'border-primary bg-primary text-primary-foreground'
          : 'border-border text-transparent',
        className,
      )}
      style={checked ? undefined : { background: 'var(--panel-input-bg)' }}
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
        <span className='pointer-events-none h-0.5 w-2 rounded bg-foreground-muted' />
      ) : (
        checked && (
          <Check
            size={11}
            strokeWidth={3}
            className='pointer-events-none dark:text-foreground-muted'
          />
        )
      )}
    </label>
  );
}
