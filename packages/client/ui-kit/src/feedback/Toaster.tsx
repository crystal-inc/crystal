import { useSyncExternalStore } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Button } from '../buttons/Button';
import { IconButton } from '../buttons/IconButton';
import { X } from '../icons';
import { cn } from '../utils/cn';
import {
  subscribeToasts,
  getToastsSnapshot,
  dismissToast,
  type Toast,
  type ToastPlacement,
} from './notify';

/**
 * The toast HOST — mount ONCE at each app root. Reads the
 * module-level {@link import('./notify').notify} store via `useSyncExternalStore`
 * and paints each toast as an accessible `role="status"` card with framer-motion
 * enter/exit (the repo's animation standard — no CSS-keyframe toasts).
 *
 * Purely presentational + CSS-variable themed like the rest of ui-kit; the store
 * (and the `notify()` entry) live in the React-free sibling module so a non-React
 * caller can push toasts without pulling framer-motion.
 */

function ToastCard({ toast }: { toast: Toast }): React.JSX.Element {
  const reducedMotion = useReducedMotion();
  const corner = toast.placement === 'bottom-right';
  const onAction = (): void => {
    if (toast.button?.action() !== false) dismissToast(toast.id);
  };
  return (
    <motion.div
      role='status'
      initial={reducedMotion ? false : { opacity: 0, y: 14, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reducedMotion ? undefined : { opacity: 0, y: 8, scale: 0.96 }}
      transition={
        reducedMotion
          ? { duration: 0 }
          : { type: 'spring', stiffness: 520, damping: 34, mass: 0.7 }
      }
      className={cn(
        'pointer-events-auto flex gap-3 px-4 text-title shadow-lg backdrop-blur-md',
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
          onClick={() => dismissToast(toast.id)}
        />
      )}
    </motion.div>
  );
}

const placements: Record<ToastPlacement, string> = {
  'bottom-center': 'left-1/2 -translate-x-1/2 items-center',
  'bottom-right': 'right-4 items-end',
};

export function Toaster(): React.JSX.Element {
  const toasts = useSyncExternalStore(
    subscribeToasts,
    getToastsSnapshot,
    getToastsSnapshot,
  );
  return (
    <>
      {Object.entries(placements).map(([placement, className]) => (
        <div
          key={placement}
          aria-live='polite'
          className={cn(
            'pointer-events-none fixed bottom-4 z-[120] flex flex-col gap-2',
            className,
          )}
        >
          <AnimatePresence initial={false}>
            {toasts
              .filter((toast) => toast.placement === placement)
              .map((toast) => (
                <ToastCard key={toast.id} toast={toast} />
              ))}
          </AnimatePresence>
        </div>
      ))}
    </>
  );
}

export { notify } from './notify';
export type {
  ToastOptions,
  ToastHandle,
  ToastButton,
  ToastPlacement,
} from './notify';
