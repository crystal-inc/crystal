import { type ReactNode, type ButtonHTMLAttributes, type Ref } from 'react';
import { cn } from '../utils/cn';

export interface ToolIconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  /** Selected state — applies the accent and (for icon-only buttons) lifts the
   *  icon and reveals the indicator dot under it. */
  active?: boolean;
  /** The icon (an SVG). */
  icon: ReactNode;
  /** Optional label under the icon. When present, there is no indicator dot —
   *  the accent alone marks the active state. */
  label?: ReactNode;
  /** Show the active indicator dot (icon-only buttons). Off for dense / compact
   *  buttons. Ignored when a `label` is set. Default true. */
  showIndicator?: boolean;
  /** Active-state accent classes (color, optionally `[&_svg]:fill-current` to fill
   *  the icon). Default the primary accent + fill; pass just a color for an
   *  outline-only icon, or the `ai` accent for AI surfaces. */
  activeClassName?: string;
  ref?: Ref<HTMLButtonElement>;
}

const DEFAULT_ACTIVE = 'text-primary [&_svg]:fill-current';
const INACTIVE =
  'text-foreground-secondary hover:bg-surface-hover hover:text-foreground';

/**
 * Icon button with the editor's active-indicator treatment, shared by the
 * toolbar tools and the left-rail nav. On hover the icon takes the foreground
 * color over a subtle surface; when active it takes the accent color. An
 * icon-only button also lifts the icon and shows a dot under it; a labelled
 * button marks active with the accent alone. Spreads arbitrary button props
 * (role, aria-*, tabIndex, onKeyDown, title, …) so callers keep their semantics
 * (a tablist tab, a plain tool button, …). Shape / size come from `className`.
 */
export function ToolIconButton({
  active = false,
  icon,
  label,
  showIndicator = true,
  activeClassName = DEFAULT_ACTIVE,
  className,
  ref,
  ...rest
}: ToolIconButtonProps) {
  const hasLabel = label != null;
  const showDot = showIndicator && !hasLabel;

  return (
    <button
      ref={ref}
      type='button'
      className={cn(
        'relative flex flex-col items-center justify-center cursor-pointer transition-[color,background-color,width,height] duration-200',
        active ? activeClassName : INACTIVE,
        className,
      )}
      {...rest}
    >
      <span
        className={cn(
          'flex flex-col items-center gap-1 transition-transform duration-200',
          showDot && active && '-translate-y-0.5',
        )}
      >
        {icon}
        {hasLabel && (
          <span className='text-caption font-medium leading-none'>{label}</span>
        )}
      </span>
      {showDot && (
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute bottom-1.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-current transition-all duration-150',
            active ? 'scale-100 opacity-100' : 'scale-50 opacity-0',
          )}
        />
      )}
    </button>
  );
}
