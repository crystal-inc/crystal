import { toast as sonnerToast } from 'sonner';
import { IconButton } from '../buttons/IconButton';
import { Button } from '../buttons/Button';
import { Loader2, X } from '../icons';
import { cn } from '../utils/cn';
import type { Toast } from './notify';
import {
  noticeActionClassName,
  noticePresentation,
} from './noticePresentation';

/** The quieter text of a corner toast: a titled message's body and its text close. */
const MUTED_TEXT = 'text-[var(--toast-text-muted,var(--foreground-muted))]';

export function ToastCard({ toast }: { toast: Toast }): React.JSX.Element {
  const corner = toast.placement === 'app';
  const { icon: Icon, accent } = noticePresentation[toast.severity];
  const iconOnly = Boolean(toast.button?.icon) && !toast.button?.iconWithText;
  // A title, or a text close beside the action, stacks the body over a row of actions.
  const stacked = Boolean(toast.title || toast.dismissText);
  const inlineAction = iconOnly && !stacked;
  const ButtonIcon = toast.button?.icon;
  const Medal = corner ? toast.medal : undefined;
  const dismiss = (): void => {
    sonnerToast.dismiss(toast.id);
  };
  const onAction = (): void => {
    if (toast.button?.action() !== false) dismiss();
  };
  const action =
    toast.button && iconOnly && ButtonIcon ? (
      <IconButton
        icon={ButtonIcon}
        size={14}
        variant='compact'
        ariaLabel={toast.button.text}
        className='h-6 w-6 shrink-0 rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground'
        onClick={onAction}
      />
    ) : toast.button ? (
      <Button
        type='button'
        variant={toast.button.variant === 'link' ? 'ghost' : 'primary'}
        icon={
          ButtonIcon ? <ButtonIcon aria-hidden='true' size={14} /> : undefined
        }
        className={cn(
          'shrink-0',
          toast.button.variant === 'link' && noticeActionClassName,
          toast.button.variant === 'highlight' &&
            'bg-[var(--highlight)] text-[var(--highlight-foreground)] hover:bg-[var(--highlight-hover)]',
        )}
        onClick={onAction}
      >
        {toast.button.text}
      </Button>
    ) : null;
  const textDismiss =
    toast.dismissible && toast.dismissText ? (
      <Button
        type='button'
        variant='ghost'
        className={cn('shrink-0', MUTED_TEXT)}
        onClick={dismiss}
      >
        {toast.dismissText}
      </Button>
    ) : null;
  const card = (
    <div
      className={cn(
        'relative flex gap-2.5 px-3 text-label leading-5 backdrop-blur-md',
        inlineAction ? 'items-center' : 'items-start',
        toast.button || toast.dismissible
          ? 'pointer-events-auto'
          : 'pointer-events-none',
        corner
          ? // The app's floating cards (the dashboard's menus): `bg.raised`, `radius.xl`, the
            // raised shadow and no border, 13/400: themed by the app through `--toast-*`.
            'w-70 max-w-[calc(100vw-2rem)] rounded-[12px] py-3 text-[13px] font-normal leading-5 bg-[var(--toast-bg,var(--color-surface-elevated))] shadow-[var(--toast-shadow,0_10px_15px_-3px_rgb(0_0_0/0.1))] text-[var(--toast-text,var(--foreground))]'
          : 'max-w-sm rounded-lg py-2.5 shadow-lg bg-[var(--color-surface-elevated)] text-[var(--foreground)] border border-[var(--glass-border)]',
      )}
    >
      {Medal ? (
        <span
          aria-hidden='true'
          className='absolute -top-[22px] left-3 grid h-11 w-11 place-items-center rounded-full bg-[var(--highlight)] text-[var(--highlight-foreground)] shadow-[0_6px_14px_-4px_var(--highlight-glow,transparent)]'
        >
          <Medal size={22} />
        </span>
      ) : toast.busy ? (
        <Loader2
          aria-hidden='true'
          size={14}
          className='mt-[3px] shrink-0 animate-spin text-[var(--foreground-muted)]'
        />
      ) : toast.severity !== 'info' ? (
        <Icon
          aria-hidden='true'
          size={14}
          className={cn('shrink-0', !inlineAction && 'mt-[3px]', accent)}
        />
      ) : null}
      {stacked ? (
        <div
          className={cn('flex min-w-0 flex-1 flex-col', Medal && 'pt-[18px]')}
        >
          {toast.title ? (
            <span className='min-w-0 font-medium [overflow-wrap:anywhere]'>
              {toast.title}
            </span>
          ) : null}
          <span
            className={cn(
              'min-w-0 [overflow-wrap:anywhere]',
              toast.title && MUTED_TEXT,
            )}
          >
            {toast.message}
          </span>
          {action || textDismiss ? (
            <div className='mt-2.5 flex flex-wrap items-center gap-1.5'>
              {action}
              {textDismiss}
            </div>
          ) : null}
        </div>
      ) : (
        // An icon action stays on the message's line; a text action may wrap.
        <div
          className={cn(
            'flex min-w-0 flex-1 gap-x-3 gap-y-1',
            inlineAction ? 'items-center' : 'flex-wrap items-start',
          )}
        >
          <span
            className={cn(
              'min-w-0 [overflow-wrap:anywhere]',
              inlineAction ? 'flex-1' : 'flex-[1_1_12rem]',
            )}
          >
            {toast.message}
          </span>
          {action}
        </div>
      )}
      {toast.dismissible && !toast.dismissText && (
        <IconButton
          icon={X}
          size={14}
          variant='compact'
          ariaLabel='Dismiss notification'
          className='h-6 w-6 rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground'
          onClick={dismiss}
        />
      )}
    </div>
  );
  // The medal rises out of the card on a disc of the card's own surface and shadow, drawn
  // behind the card so the shadow shows only where the disc stands above it.
  return Medal ? (
    <div className='pointer-events-none relative pt-[22px]'>
      <span
        aria-hidden='true'
        className='absolute -top-1 left-2 h-[52px] w-[52px] rounded-full bg-[var(--toast-bg,var(--color-surface-elevated))] shadow-[var(--toast-shadow,0_10px_15px_-3px_rgb(0_0_0/0.1))]'
      />
      {card}
    </div>
  ) : (
    card
  );
}
