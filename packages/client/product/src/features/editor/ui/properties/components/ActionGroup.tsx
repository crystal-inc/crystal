import type { MouseEventHandler, ReactNode } from 'react';
import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';

/** One-shot actions in one field's box, in equal parts with hairlines between them. */
export function ActionGroup({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role='group'
      aria-label={label}
      className={cn(
        'flex min-w-0 overflow-hidden rounded-md [&_button]:border-[var(--panel-separator)] [&_button+button]:border-l [&>fieldset+fieldset>button]:border-l',
        FIELD_SURFACE_CLASS,
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * Several groups of actions in one field's box, as one row across the panel:
 * the hairlines part the groups, and every action is equally wide.
 */
export function ActionStrip({ children }: { children: ReactNode }) {
  return (
    <div
      className={cn(
        'flex min-w-0 overflow-hidden rounded-md [&>*+*]:border-l [&>*]:border-[var(--panel-separator)]',
        FIELD_SURFACE_CLASS,
      )}
    >
      {children}
    </div>
  );
}

export function ActionStripGroup({
  label,
  children,
}: {
  label: string;
  children: readonly ReactNode[];
}) {
  return (
    <div
      role='group'
      aria-label={label}
      className='flex min-w-0'
      style={{ flex: `${children.length} 1 0%` }}
    >
      {children}
    </div>
  );
}

/**
 * One action of an `ActionGroup` or an `ActionStrip`. It has no active state: what it did shows on
 * the canvas and in the fields. An unavailable action with a reason stays
 * focusable and hoverable, so its tooltip can give the reason; one without a
 * reason is simply disabled.
 */
export function ActionButton({
  label,
  icon,
  onClick,
  disabled,
  unavailableReason,
}: {
  label: string;
  icon: ReactNode;
  onClick: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  unavailableReason?: string;
}) {
  const button = (
    <button
      type='button'
      aria-label={label}
      aria-disabled={unavailableReason ? true : undefined}
      onClick={unavailableReason ? undefined : onClick}
      onContextMenu={(event) => event.preventDefault()}
      disabled={!unavailableReason && disabled}
      // The icon alone fades, so the hairline beside it stays as it is.
      className='flex h-control min-w-0 flex-1 cursor-pointer items-center justify-center text-foreground-secondary transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:outline-none focus-visible:ring-inset disabled:cursor-default disabled:hover:bg-transparent aria-disabled:cursor-not-allowed aria-disabled:hover:bg-transparent disabled:[&>svg]:opacity-30 aria-disabled:[&>svg]:opacity-30'
    >
      {icon}
    </button>
  );
  return unavailableReason ? (
    <Tooltip description={unavailableReason} size='compact'>
      {button}
    </Tooltip>
  ) : (
    <Tooltip label={label} size='compact'>
      {button}
    </Tooltip>
  );
}
