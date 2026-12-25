import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { ACTIVE_SURFACE_CLASS } from '@repo/ui-kit/buttons/activeSurface';
import { cn } from '@repo/ui-kit/utils/cn';

/**
 * `regular` stands on a page beside a setting; `compact` in the editor's rows,
 * where the button around its low track is taller, so it is easy to hit.
 */
const SIZES = {
  regular: {
    button: 'h-5 rounded-full',
    track: 'h-5 w-8',
    knob: 'size-4',
    off: 'bg-[var(--dashboard-well)] [box-shadow:var(--app-control-shadow)]',
  },
  compact: {
    button: 'h-6 rounded-[6px]',
    track: 'h-4 w-7',
    knob: 'size-3',
    off: 'bg-foreground/15',
  },
} as const;

/** An on/off control: a track with a knob in it, black while it is on. */
export function Switch({
  label,
  checked,
  onChange,
  size = 'regular',
  children,
  className,
  ...props
}: Omit<
  ComponentPropsWithoutRef<'button'>,
  'children' | 'onChange' | 'onClick' | 'role' | 'type'
> & {
  /** The accessible name; a visible label beside it says the same. */
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  size?: keyof typeof SIZES;
  /** A glyph on the knob, of what the switch now does. */
  children?: ReactNode;
}) {
  const look = SIZES[size];
  return (
    <button
      {...props}
      type='button'
      role='switch'
      aria-label={label}
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        'flex shrink-0 cursor-pointer items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 disabled:cursor-not-allowed disabled:opacity-50',
        look.button,
        className,
      )}
    >
      <span
        aria-hidden='true'
        className={cn(
          'relative inline-flex shrink-0 items-center rounded-full',
          look.track,
          checked
            ? ACTIVE_SURFACE_CLASS
            : cn(look.off, 'dark:bg-[var(--app-switch-track-off)]'),
        )}
      >
        <span
          className={cn(
            'absolute left-0.5 flex items-center justify-center rounded-full bg-[var(--white)] text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.2)] transition-transform motion-reduce:transition-none',
            look.knob,
            checked
              ? 'translate-x-3 dark:bg-[var(--app-switch-thumb-on)] dark:text-[var(--app-switch-thumb-off)]'
              : 'dark:bg-[var(--app-switch-thumb-off)] dark:text-[var(--app-switch-thumb-on)]',
          )}
        >
          {children}
        </span>
      </span>
    </button>
  );
}
