import { useCallback, useState, type ReactNode } from 'react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';

/**
 * In-app replacement for `window.confirm()` — same modal flow, styled with
 * the rest of the app's Dialog component, non-blocking.
 *
 * Usage:
 *   const { confirm, element } = useConfirmDialog();
 *   // ...
 *   const ok = await confirm({ message: 'Delete?', destructive: true });
 *   // render `element` somewhere in the tree (idempotent — null when idle)
 */
export interface ConfirmOptions {
  message: ReactNode;
  title?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}

interface Pending {
  options: ConfirmOptions;
  resolve: (ok: boolean) => void;
}

export function useConfirmDialog() {
  const [pending, setPending] = useState<Pending | null>(null);

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise((resolve) => {
      setPending((current) => {
        current?.resolve(false);
        return { options, resolve };
      });
    });
  }, []);

  const close = useCallback((ok: boolean) => {
    setPending((current) => {
      current?.resolve(ok);
      return null;
    });
  }, []);

  const element = pending ? (
    <Dialog open onClose={() => close(false)} ariaLabel={pending.options.title ?? 'Confirmation'} closeOnOutsideClick glass={false} className="w-[360px] p-0">
      <div className="flex flex-col gap-3 p-4">
        {pending.options.title && (
          <span className="text-title font-semibold text-[var(--foreground)]">
            {pending.options.title}
          </span>
        )}
        <div className="text-section-label text-[var(--foreground)]">{pending.options.message}</div>
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => close(false)}
            className="h-7 px-3 rounded-md text-label text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors"
          >
            {pending.options.cancelLabel ?? 'Cancel'}
          </button>
          <button
            type="button"
            onClick={() => close(true)}
            className={`h-7 px-3 rounded-md text-label font-medium transition-colors ${
              pending.options.destructive
                ? 'bg-red-500 text-white hover:bg-red-600'
                : 'bg-[var(--foreground)] text-[var(--panel-bg)]'
            }`}
          >
            {pending.options.confirmLabel ?? 'Confirm'}
          </button>
        </div>
      </div>
    </Dialog>
  ) : null;

  return { confirm, element };
}
