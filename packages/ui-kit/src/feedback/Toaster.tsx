import { useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { cn } from '../utils/cn';
import {
  subscribeToasts,
  getToastsSnapshot,
  dismissToast,
  type Toast,
} from './notify';

/**
 * The toast HOST — mount ONCE at the app root (apps/web `Layout.tsx`). Reads the
 * module-level {@link import('./notify').notify} store via `useSyncExternalStore`
 * and paints each toast as an accessible `role="status"` card with framer-motion
 * enter/exit (the repo's animation standard — no CSS-keyframe toasts).
 *
 * Purely presentational + CSS-variable themed like the rest of ui-kit; the store
 * (and the `notify()` entry) live in the React-free sibling module so a non-React
 * caller can push toasts without pulling framer-motion.
 */

function ToastCard({ toast }: { toast: Toast }): React.JSX.Element {
  return (
    <motion.div
      role="status"
      initial={{ opacity: 0, y: 14, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.96 }}
      transition={{ type: 'spring', stiffness: 520, damping: 34, mass: 0.7 }}
      className={cn(
        'pointer-events-auto flex max-w-sm items-center gap-3 rounded-xl px-4 py-2.5 text-sm shadow-lg backdrop-blur-md',
        'bg-[var(--color-surface-elevated)] text-[var(--foreground)]',
        'border border-[var(--glass-border,rgba(0,0,0,0.08))]',
        toast.error && 'border-l-2 border-l-red-500',
      )}
    >
      <span className="min-w-0 flex-1">{toast.message}</span>
      {toast.button && (
        <button
          type="button"
          className="shrink-0 cursor-pointer font-medium text-[var(--primary)] hover:opacity-80"
          onClick={() => {
            const keepOpen = toast.button!.action();
            if (keepOpen !== false) dismissToast(toast.id);
          }}
        >
          {toast.button.text}
        </button>
      )}
    </motion.div>
  );
}

export function Toaster(): React.JSX.Element {
  const toasts = useSyncExternalStore(subscribeToasts, getToastsSnapshot, getToastsSnapshot);
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 left-1/2 z-[120] flex -translate-x-1/2 flex-col items-center gap-2"
    >
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <ToastCard key={t.id} toast={t} />
        ))}
      </AnimatePresence>
    </div>
  );
}

export { notify } from './notify';
export type { ToastOptions, ToastHandle, ToastButton } from './notify';
