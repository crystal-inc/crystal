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

function DashboardDialogTitle({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <div className='flex min-w-0 flex-col gap-0.5'>
      <h2 className={DIALOG_TITLE_CLASS}>{title}</h2>
      {description ? (
        <p className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
          {description}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A dialog that shows something and is closed: its title row with a cross, over `children`. One
 * that asks for something and does it is a `DashboardFormDialog`.
 */
export function DashboardDialog({
  title,
  description,
  busy = false,
  onClose,
  className,
  initialFocus,
  returnFocus,
  children,
}: {
  title: string;
  /** One line under the title, when the action needs saying. */
  description?: string;
  /** While true, nothing closes the dialog. */
  busy?: boolean;
  onClose(): void;
  className?: string;
  initialFocus?: ComponentProps<typeof Dialog>['initialFocus'];
  returnFocus?: ComponentProps<typeof Dialog>['returnFocus'];
  children: ReactNode;
}) {
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Dialog
      open
      ariaLabel={title}
      onClose={close}
      initialFocus={initialFocus}
      returnFocus={returnFocus}
      closeOnOutsideClick={!busy}
      surface='bare'
      className={cn(
        'dashboard-surface flex w-[400px] max-w-[calc(100vw-32px)] flex-col gap-4 p-5',
        className,
      )}
      style={DASHBOARD_DIALOG_SURFACE}
    >
      <div className='flex items-start gap-2'>
        <div className='min-w-0 flex-1 pt-1'>
          <DashboardDialogTitle title={title} description={description} />
        </div>
        <button
          type='button'
          aria-label='Close'
          disabled={busy}
          onClick={close}
          className='flex size-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--dashboard-text-tertiary)] transition-colors hover:bg-[var(--dashboard-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 disabled:opacity-50'
        >
          <X aria-hidden='true' size={16} strokeWidth={1.5} />
        </button>
      </div>
      {children}
    </Dialog>
  );
}
