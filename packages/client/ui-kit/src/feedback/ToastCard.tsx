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

export function ToastCard({ toast }: { toast: Toast }): React.JSX.Element {
  const corner = toast.placement === 'app';
  const { icon: Icon, accent } = noticePresentation[toast.severity];
  const onAction = (): void => {
    if (toast.button?.action() !== false) sonnerToast.dismiss(toast.id);
  };
  return (
    <div
      className={cn(
        'flex items-start gap-2.5 px-3 text-label leading-5 shadow-lg backdrop-blur-md',
        toast.button || toast.dismissible
          ? 'pointer-events-auto'
          : 'pointer-events-none',
        corner
          ? 'w-70 max-w-[calc(100vw-2rem)] items-start rounded-md py-3.5 leading-5'
          : 'max-w-sm rounded-lg py-2.5',
        'bg-[var(--color-surface-elevated)] text-[var(--foreground)]',
        'border border-[var(--glass-border)]',
      )}
    >
      {toast.busy ? (
        <Loader2
          aria-hidden='true'
          size={14}
          className='mt-[3px] shrink-0 animate-spin text-[var(--foreground-muted)]'
        />
      ) : toast.severity !== 'info' ? (
        <Icon
          aria-hidden='true'
          size={14}
          className={cn('mt-[3px] shrink-0', accent)}
        />
      ) : null}
      <div className='flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-1'>
        <span className='min-w-0 flex-[1_1_12rem] [overflow-wrap:anywhere]'>
          {toast.message}
        </span>
        {toast.button?.icon ? (
          <IconButton
            icon={toast.button.icon}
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
            className={cn(
              'shrink-0',
              toast.button.variant === 'link' && noticeActionClassName,
            )}
            onClick={onAction}
          >
            {toast.button.text}
          </Button>
        ) : null}
      </div>
      {toast.dismissible && (
        <IconButton
          icon={X}
          size={14}
          variant='compact'
          ariaLabel='Dismiss notification'
          className='h-6 w-6 rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground'
          onClick={() => sonnerToast.dismiss(toast.id)}
        />
      )}
    </div>
  );
}
