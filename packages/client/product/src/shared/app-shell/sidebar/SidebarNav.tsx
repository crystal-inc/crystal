import type { ReactNode } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { SIDEBAR_CAPTION, SIDEBAR_LIST, SIDEBAR_ROW } from './sidebarMetrics';
import { CrystalMark } from '@/shared/components/CrystalMark';

/** `width.panel` in the dashboard's design: the sidebar of every tray window. */
export const SIDEBAR_WIDTH = 240;

/**
 * The sidebar of a tray window. It sits ON THE SHELL, beside the content tray, as navigation
 * chrome. The window has no title row: the top padding clears the window's own controls, which
 * sit over the sidebar.
 */
export function SidebarNav({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    // 12px each side of the rows: 4px here plus the 8px gap to the tray on the right.
    <nav
      aria-label={label}
      className={cn(SIDEBAR_LIST, 'pb-3 pl-3 pr-1 pt-8')}
      style={{ width: SIDEBAR_WIDTH }}
    >
      {children}
    </nav>
  );
}

/**
 * The product's name heading a sidebar, centred between the window's controls above and the
 * first row below: the same gap on both sides of the name.
 */
export function SidebarBrand() {
  return (
    <p className='mb-2 flex h-9 min-w-0 shrink-0 items-center gap-2 px-2 text-[14px] font-semibold leading-5 tracking-[-0.01em] text-[var(--dashboard-text)]'>
      <CrystalMark solid className='size-4 shrink-0' />
      <span className='truncate'>Crystal</span>
    </p>
  );
}

/**
 * The row is one shape in two states: quiet with a hover surface at rest, the control fill held
 * down while its screen is the open one. The sidebar is navigation, not content: at rest it reads
 * a step quieter than the page, and only the open screen (or the row under the pointer) comes
 * forward.
 */
export function SidebarNavRow({
  icon,
  label,
  trailing,
  active = false,
  disabled = false,
  onClick,
}: {
  icon: ReactNode;
  label: ReactNode;
  trailing?: ReactNode;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type='button'
      aria-current={active ? 'page' : undefined}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        SIDEBAR_ROW,
        'group/row transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 disabled:pointer-events-none disabled:opacity-40',
        active
          ? 'bg-[var(--dashboard-control)] font-medium text-[var(--dashboard-text)]'
          : 'font-normal text-[var(--dashboard-text-tertiary)] hover:bg-[var(--dashboard-hover)] hover:text-[var(--dashboard-text)]',
      )}
    >
      <span
        className={cn(
          'flex size-4 shrink-0 items-center justify-center transition-colors',
          active
            ? 'text-[var(--dashboard-text)]'
            : 'text-[var(--dashboard-text-tertiary)] opacity-75 group-hover/row:opacity-100',
        )}
      >
        {icon}
      </span>
      <span className='min-w-0 flex-1 truncate'>{label}</span>
      {trailing}
    </button>
  );
}

/** A named run of rows ("Projects", "Personal"): a quiet caption over the rows it heads. */
export function SidebarGroup({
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
      className={cn('flex flex-col gap-0.5 pt-5', className)}
    >
      <p
        aria-hidden='true'
        className={cn(
          SIDEBAR_CAPTION,
          'flex text-[var(--dashboard-text-tertiary)]',
        )}
      >
        {label}
      </p>
      {children}
    </div>
  );
}
