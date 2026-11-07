import type { ComponentPropsWithRef, ReactNode } from 'react';
import { Plus } from '@repo/ui-kit/icons';
import { WORK_SURFACE_TRAY_RADIUS } from '@/shared/app-shell/metrics';

const TILE_STYLE = { borderRadius: WORK_SURFACE_TRAY_RADIUS } as const;

/**
 * One quick action on the dashboard: a grey row with a plus and what it starts. Quieter than a
 * file card — no shadow, no badge, a step darker than the surface — so the work stays the loudest
 * thing on the page. Its corners are the prompt's and the file cards', and it sits on their grid,
 * so the column keeps one shape and one set of edges.
 */
export function ActionTile({
  label,
  description,
  icon,
  className,
  ...button
}: Omit<ComponentPropsWithRef<'button'>, 'children'> & {
  readonly label: string;
  readonly description?: string;
  /** Replaces the plus for an action that does not create something. */
  readonly icon?: ReactNode;
}) {
  return (
    <button
      type='button'
      {...button}
      style={{ ...TILE_STYLE, ...button.style }}
      className={[
        'flex h-16 w-full min-w-0 cursor-pointer items-center gap-3 bg-[var(--dashboard-well)] px-4 text-left transition-colors',
        'hover:bg-[var(--dashboard-control)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30',
        'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-[var(--dashboard-well)]',
        className ?? '',
      ].join(' ')}
    >
      <span className='flex shrink-0 text-[var(--dashboard-text-tertiary)]'>
        {icon ?? <Plus aria-hidden='true' size={18} strokeWidth={1.5} />}
      </span>
      <span className='flex min-w-0 flex-col'>
        <span className='truncate text-[13px] font-medium leading-5 text-[var(--dashboard-text)]'>
          {label}
        </span>
        {description ? (
          <span className='truncate text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
            {description}
          </span>
        ) : null}
      </span>
    </button>
  );
}
