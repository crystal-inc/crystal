import type { FormEventHandler, ReactNode } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  DASHBOARD_BUTTON_SHAPE_CLASS,
  DASHBOARD_DIALOG_SURFACE,
  DIALOG_TITLE_CLASS,
} from './DashboardDialog';

/**
 * A dialog that asks for something and does it: a name, a place, an address. It is the shape of
 * the dashboard's prompt and file cards: what is asked on a white card, and on the tray under it
 * what can be done with it. Cancel is the way out, so there is no cross as well.
 */
export function DashboardFormDialog({
  title,
  hint,
  aside,
  busy = false,
  closeOnOutsideClick = !busy,
  onClose,
  onSubmit,
  submit,
  children,
}: {
  title: string;
  /** What to know before doing it, quietly under what is asked. */
  hint?: ReactNode;
  /** At the start of the tray: where the result will go. */
  aside?: ReactNode;
  /** While true, nothing closes the dialog. */
  busy?: boolean;
  closeOnOutsideClick?: boolean;
  onClose(): void;
  /** Enter in a field, and the confirming action where that is a `submit` button. */
  onSubmit?: FormEventHandler<HTMLFormElement>;
  /** The confirming action. */
  submit: ReactNode;
  children?: ReactNode;
}) {
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Dialog
      open
      ariaLabel={title}
      onClose={close}
      closeOnOutsideClick={closeOnOutsideClick}
      surface='bare'
      className='dashboard-surface w-[400px] max-w-[calc(100vw-32px)]'
      style={{
        ...DASHBOARD_DIALOG_SURFACE,
        background: 'var(--app-prompt-tray-bg)',
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit?.(event);
        }}
        className='rounded-[inherit]'
      >
        <div className='flex flex-col gap-2.5 rounded-[inherit] bg-[var(--app-prompt-card-bg)] p-3 [box-shadow:0_0_0_1px_var(--app-hairline)]'>
          <h2 className={DIALOG_TITLE_CLASS}>{title}</h2>
          {children}
          {hint ? (
            <p className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
              {hint}
            </p>
          ) : null}
        </div>
        <div className='flex flex-wrap items-center justify-end gap-1 px-3 py-2'>
          {aside ? (
            // Keeps its room: a notice that comes with the action goes on a row of its own.
            <div className='flex min-w-0 flex-[1_1_160px] items-center text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
              {aside}
            </div>
          ) : null}
          <Button
            variant='ghost'
            disabled={busy}
            onClick={close}
            className={cn(
              DASHBOARD_BUTTON_SHAPE_CLASS,
              'font-normal text-[var(--editor-list-text)]',
            )}
          >
            Cancel
          </Button>
          {submit}
        </div>
      </form>
    </Dialog>
  );
}

/** The confirming action of a `DashboardFormDialog`. */
export function DashboardSubmitButton({
  disabled = false,
  busy = false,
  children,
}: {
  /** There is nothing to confirm yet. */
  disabled?: boolean;
  /** It is being done. */
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <Button
      type='submit'
      variant='primary'
      disabled={disabled}
      busy={busy}
      className={DASHBOARD_BUTTON_SHAPE_CLASS}
    >
      {children}
    </Button>
  );
}
