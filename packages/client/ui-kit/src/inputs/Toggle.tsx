import { type InputHTMLAttributes, type JSX } from 'react';
import { Check } from 'lucide-react';
import { cn } from '../utils/cn';

interface ToggleProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'checked' | 'onChange'> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
}

/**
 * Panel boolean toggle — a themed checkbox that reads exactly like the rest of
 * the property panel: a subtle {@link `--panel-input-bg`} square when off, the
 * primary accent + a check when on. Built on a real (overlaid, transparent)
 * `<input type="checkbox">` so it keeps native checkbox semantics: `role="checkbox"`,
 * a readable `.checked`, keyboard/label toggling, and any forwarded `aria-*`
 * (spread via `...rest`, so callers pass `aria-label` for an accessible name).
 * The single boolean control across every panel surface — no raw checkboxes.
 */
export function Toggle({
  checked,
  onChange,
  className,
  disabled,
  ...rest
}: ToggleProps): JSX.Element {
  return (
    <label
      className={cn(
        'relative inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
        disabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer',
        checked
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border text-transparent',
        className,
      )}
      style={checked ? undefined : { background: 'var(--panel-input-bg)' }}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="absolute inset-0 m-0 cursor-pointer opacity-0 disabled:cursor-not-allowed"
        {...rest}
      />
      {checked && <Check size={11} strokeWidth={3} className="pointer-events-none" />}
    </label>
  );
}
