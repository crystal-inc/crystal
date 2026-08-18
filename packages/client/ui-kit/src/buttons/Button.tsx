import { type ButtonHTMLAttributes, type ReactNode, type JSX } from 'react';
import { cn } from '../utils/cn';

type ButtonVariant =
  | 'default'
  | 'primary'
  | 'destructive'
  | 'ghost'
  | 'menuGhost';

interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Visual treatment. `primary` = filled accent, `ghost` = text-only with a
   *  hover surface, `default` = subtle filled panel button. */
  variant?: ButtonVariant;
  /** Optional leading icon (an SVG element). */
  icon?: ReactNode;
  children?: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  // The accept action, in the app's ink. Not `--primary`: that blue also draws
  // every focus ring in the product, so it cannot double as "this is the button
  // that commits".
  primary: 'bg-app-inverted text-app-inverted-foreground',
  // Same weight, different promise — reserved for actions that destroy.
  destructive: 'bg-red-500 text-white hover:bg-red-600',
  ghost: 'text-foreground-muted hover:bg-surface-hover hover:text-foreground',
  menuGhost:
    'text-app-menu hover:bg-surface-hover hover:text-foreground',
  default: 'bg-[var(--panel-input-bg)] text-foreground hover:bg-surface-hover',
};

/**
 * The editor's text button — a label (optionally with a leading icon) sharing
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
  ...rest
}: ButtonProps): JSX.Element {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex h-7 items-center justify-center gap-1 rounded-lg px-2 text-label font-medium transition-colors cursor-pointer',
        'disabled:cursor-not-allowed disabled:opacity-40',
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
