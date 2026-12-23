import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { X } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { WORK_SURFACE_CORNER_RADIUS } from '../metrics';

/**
 * The dashboard's small dialogs (New file, Import from website): the dialog renders in a portal,
 * outside the dashboard's token scope, so it carries that scope itself, with the surface and shadow
 * of every floating card.
 */
const DASHBOARD_DIALOG_STYLE: CSSProperties = {
  background: 'var(--dashboard-raised)',
  borderRadius: WORK_SURFACE_CORNER_RADIUS,
  boxShadow: 'var(--floating-shadow)',
};

/** The dialog's confirming action, as the dashboard's New file button: the shared primary
 *  `Button` in the shape of the buttons beside it (`SURFACE_BUTTON_CLASS`). */
export const DASHBOARD_PRIMARY_BUTTON_CLASS =
  'gap-2 rounded-[8px] px-3 text-[13px] leading-5';

/** The dialog's own frame, with its title row and close button; `children` is its body. */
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
      style={DASHBOARD_DIALOG_STYLE}
    >
      <div className='flex items-start gap-2'>
        <div className='flex min-w-0 flex-1 flex-col gap-0.5 pt-1'>
          <h2 className='text-[14px] font-semibold leading-5 text-[var(--dashboard-text)]'>
            {title}
          </h2>
          {description ? (
            <p className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
              {description}
            </p>
          ) : null}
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
