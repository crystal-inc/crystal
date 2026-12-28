import {
  type ButtonHTMLAttributes,
  type ReactNode,
  type JSX,
  type Ref,
} from 'react';
import { FIELD_SURFACE_CLASS } from '../inputs/fieldSurface';
import { cn } from '../utils/cn';
import { ACTIVE_ACTION_CLASS, ACTIVE_ACTION_IDLE_CLASS } from './activeSurface';

type ButtonVariant = 'default' | 'primary' | 'destructive' | 'ghost';

interface ButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  ref?: Ref<HTMLButtonElement>;
  /** Visual treatment. `primary` = filled accent, `ghost` = text-only with a
   *  hover surface, `default` = subtle filled panel button. */
  variant?: ButtonVariant;
  /** The action is being done: it cannot be pressed again, and a `primary` button stays black
   *  instead of taking the plain look it has while there is nothing to do. */
  busy?: boolean;
  /** Optional leading icon (an SVG element). */
  icon?: ReactNode;
  children?: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  // Black, not brand blue: the call to action is the raised black surface of
  // what is in effect (the tool in hand). `--primary` stays blue, so
  // ColorSwatch, focus rings and selection are untouched.
  primary: `${ACTIVE_ACTION_CLASS} ${ACTIVE_ACTION_IDLE_CLASS}`,
  // Same weight, different promise: reserved for actions that destroy.
  destructive: 'bg-red-500 text-white hover:bg-red-600 disabled:opacity-40',
  ghost:
    'text-foreground-muted hover:bg-surface-hover hover:text-foreground disabled:opacity-40',
  default: `text-foreground hover:bg-surface-hover disabled:opacity-40 ${FIELD_SURFACE_CLASS}`,
};

/**
 * The editor's text button: a label (optionally with a leading icon) sharing
 * the panel input metrics (`h-7 rounded-md px-2 text-label`) and the same
 * hover/active treatment as the icon buttons. The single primitive behind every
 * Run / Close / Create / Cancel / Detach / "+ property" action, so no surface
 * hand-rolls its own `<button>`. Spreads arbitrary button props (`aria-label`,
 * `disabled`, `title`, `onClick`, …) so callers keep their semantics + tests.
 */
export function Button({
  variant = 'default',
  icon,
  children,
  className,
  type = 'button',
  disabled = false,
  busy = false,
  ...rest
}: ButtonProps): JSX.Element {
  return (
    <button
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cn(
        // 30px is the shell's control height. Centred in a 42px bar row it
        // leaves 6px above and below, which is the inset every other control in
        // that row already sits on; at 28 the same row left 7.
        'inline-flex h-[30px] items-center justify-center gap-1 rounded-md px-2 text-label font-medium transition-colors cursor-pointer',
        'disabled:cursor-not-allowed',
        VARIANT_CLASSES[variant],
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}
