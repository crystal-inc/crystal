import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { X } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';

/**
 * The dashboard's small dialogs (New file, Import from website): the dialog renders in a portal,
 * outside the dashboard's token scope, so it carries that scope itself; the raised surface and
 * shadow, and the text-field fill (#f4f4f4 in light, #1f1f1f in dark) the shared Select reads.
 */
const DASHBOARD_DIALOG_STYLE: CSSProperties &
  Record<'--panel-input-bg', string> = {
  background: 'var(--dashboard-raised)',
  borderRadius: 16,
  boxShadow: 'var(--dashboard-shadow-raised)',
  '--panel-input-bg': 'var(--dashboard-field)',
};

export const DASHBOARD_DIALOG_BACKDROP_CLASS = 'bg-black/5 dark:bg-black/10';

/** A field with the buttons' contour, lifted on hover and focus: no border and no ring. */
export const DASHBOARD_FIELD_SURFACE_CLASS =
  'h-9 w-full rounded-[8px] text-[13px] leading-5 text-[var(--dashboard-text)] shadow-[var(--dashboard-shadow)] outline-none transition-shadow hover:shadow-[var(--dashboard-shadow-raised)] focus:shadow-[var(--dashboard-shadow-raised)] focus-visible:shadow-[var(--dashboard-shadow-raised)] disabled:opacity-50';

/** A text input in a dashboard dialog. */
export const DASHBOARD_FIELD_CLASS = `${DASHBOARD_FIELD_SURFACE_CLASS} bg-[var(--dashboard-field)] px-3 placeholder:text-[var(--dashboard-text-tertiary)]`;

/** The small label over a field. */
export const DASHBOARD_FIELD_LABEL_CLASS =
  'text-[12px] font-medium leading-4 text-[var(--dashboard-text-secondary)]';

/** The dialog's confirming action, as the dashboard's New file button: the shared primary
 *  `Button`, 32px tall, `radius.lg`, white in dark. */
export const DASHBOARD_PRIMARY_BUTTON_CLASS =
  'h-8 gap-2 px-3 text-[13px] dark:!bg-white dark:hover:!bg-white';
export const DASHBOARD_PRIMARY_BUTTON_STYLE: CSSProperties = {
  borderRadius: 8,
};

/** The dialog's own frame, with its title row and close button; `children` is its body. */
export function DashboardDialog({
  title,
  description,
  busy = false,
  onClose,
  className,
  backdropClassName,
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
  backdropClassName?: string;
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
      backdropClassName={backdropClassName}
      className={cn(
        'dashboard-surface flex w-[400px] max-w-[calc(100vw-32px)] flex-col gap-4 p-5',
        className,
      )}
      style={DASHBOARD_DIALOG_STYLE}
    >
      <div className='flex items-start gap-2'>
        <div className='flex min-w-0 flex-1 flex-col gap-0.5 pt-1'>
          <h2 className='text-[14px] font-semibold leading-5 tracking-[-0.01em] text-[var(--dashboard-text)]'>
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
