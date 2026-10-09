import { toast as sonnerToast } from 'sonner';
import { Button } from '../buttons/Button';
import { IconButton } from '../buttons/IconButton';
import { X } from '../icons';
import { cn } from '../utils/cn';
import type { Toast } from './notify';

export function ToastCard({ toast }: { toast: Toast }): React.JSX.Element {
  const corner = toast.placement === 'bottom-right';
  const onAction = (): void => {
    if (toast.button?.action() !== false) sonnerToast.dismiss(toast.id);
  };
  return (
    <div
      role='status'
      className={cn(
        'flex gap-3 px-4 text-title shadow-lg backdrop-blur-md',
        toast.button || toast.dismissible
          ? 'pointer-events-auto'
          : 'pointer-events-none',
        corner
          ? 'w-70 max-w-[calc(100vw-2rem)] items-start rounded-md py-3.5 leading-5'
          : 'max-w-sm items-center rounded-xl py-2.5',
        'bg-[var(--color-surface-elevated)] text-[var(--foreground)]',
        'border border-[var(--glass-border)]',
        toast.error && 'border-l-2 border-l-[var(--color-danger)]',
      )}
    >
      <div className={corner ? 'min-w-0 flex-1' : 'contents'}>
        <span className='min-w-0 flex-1'>{toast.message}</span>
        {toast.button &&
          (corner ? (
            <Button
              variant='primary'
              className='mt-3 px-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground'
              onClick={onAction}
            >
              {toast.button.text}
            </Button>
          ) : (
            <button
              type='button'
              className='shrink-0 cursor-pointer font-medium text-[var(--primary)] hover:opacity-80'
              onClick={onAction}
            >
              {toast.button.text}
            </button>
          ))}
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
