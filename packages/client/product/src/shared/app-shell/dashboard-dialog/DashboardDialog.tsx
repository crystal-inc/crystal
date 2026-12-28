import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { X } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { WORK_SURFACE_CORNER_RADIUS } from '../metrics';

/**
 * The surface of the dashboard's small dialogs. A dialog renders in a portal, outside the
 * dashboard's token scope, so it carries that scope itself (`dashboard-surface`), with the surface
 * and shadow of every floating card.
 */
export const DASHBOARD_DIALOG_SURFACE: CSSProperties = {
  background: 'var(--dashboard-raised)',
  borderRadius: WORK_SURFACE_CORNER_RADIUS,
  boxShadow: 'var(--floating-shadow)',
};

/** A `Button` in the shape of the dashboard's others (`SURFACE_BUTTON_CLASS`). */
export const DASHBOARD_BUTTON_SHAPE_CLASS =
  'gap-2 rounded-[8px] px-3 text-[13px] leading-5';

/** A dialog's title reads as a row of the sidebar does: the same size, weight and grey. */
export const DIALOG_TITLE_CLASS =
  'text-[13px] font-normal leading-5 text-[var(--editor-list-text)]';

/**
 * A dialog that shows something and is closed: its title row with a cross, over `children`. One
 * that asks for something and does it is a `DashboardFormDialog`.
 */
export function DashboardDialog({
  title,
  onClose,
  className,
  initialFocus,
  returnFocus,
  children,
}: {
  title: string;
  onClose(): void;
  className?: string;
  initialFocus?: ComponentProps<typeof Dialog>['initialFocus'];
  returnFocus?: ComponentProps<typeof Dialog>['returnFocus'];
  children: ReactNode;
}) {
  return (
    <Dialog
      open
      ariaLabel={title}
      onClose={onClose}
      initialFocus={initialFocus}
      returnFocus={returnFocus}
      closeOnOutsideClick
      surface='bare'
      className={cn(
        'dashboard-surface flex w-[400px] max-w-[calc(100vw-32px)] flex-col gap-4 p-5',
        className,
      )}
      style={DASHBOARD_DIALOG_SURFACE}
    >
      <div className='flex items-start gap-2'>
        <h2 className={cn(DIALOG_TITLE_CLASS, 'min-w-0 flex-1 pt-1')}>
          {title}
        </h2>
        <button
          type='button'
          aria-label='Close'
          onClick={onClose}
          className='flex size-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--dashboard-text-tertiary)] transition-colors hover:bg-[var(--dashboard-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
        >
          <X aria-hidden='true' size={16} strokeWidth={1.5} />
        </button>
      </div>
      {children}
    </Dialog>
  );
}
