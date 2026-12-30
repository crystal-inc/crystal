import { use, useCallback, useRef, useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { DIALOG_TITLE_CLASS } from '@/shared/app-shell/dashboard-dialog/DashboardDialog';
import {
  DismissHoldContext,
  type DismissHold,
} from '@/shared/overlays/dismissHold';

/**
 * In-app replacement for `window.confirm()`: same modal flow, styled with
 * the rest of the app's Dialog component, non-blocking.
 *
 * Usage:
 *   const { confirm, element } = useConfirmDialog();
 *   // ...
 *   const ok = await confirm({ message: 'Delete?', destructive: true });
 *   // render `element` somewhere in the tree (idempotent: null when idle)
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
  release: () => void;
}

interface UseConfirmDialogOptions {
  /**
   * The overlay this confirmation opens over, when the caller IS that
   * overlay's owner (so no provider sits above the call). Defaults to the
   * nearest `DismissHoldContext`.
   */
  hold?: DismissHold | null;
}

/**
 * While a confirmation is open it HOLDS the overlay it was opened from, so
 * one Escape or one press in the confirmation cannot also put that overlay,
 * and the question it owns, away.
 */
export function useConfirmDialog({ hold }: UseConfirmDialogOptions = {}) {
  const contextHold = use(DismissHoldContext);
  const host = hold ?? contextHold;
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const goneRef = useRef(false);

  const settle = useCallback((next: Pending | null, ok: boolean) => {
    const current = pendingRef.current;
    pendingRef.current = next;
    setPending(next);
    current?.release();
    current?.resolve(ok);
  }, []);

  const confirm = useCallback(
    (options: ConfirmOptions): Promise<boolean> =>
      new Promise((resolve) => {
        if (goneRef.current) return resolve(false);
        const release = host?.hold() ?? (() => {});
        settle({ options, resolve, release }, false);
      }),
    [host, settle],
  );

  const close = useCallback((ok: boolean) => settle(null, ok), [settle]);

  // An unmounted asker can no longer be answered: resolve it as a "no", now or
  // when a longer task asks later, and let go of its host rather than leave
  // that host unclosable.
  useMountEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
      const current = pendingRef.current;
      pendingRef.current = null;
      current?.release();
      current?.resolve(false);
    };
  });

  const element = pending ? (
    <Dialog
      open
      onClose={() => close(false)}
      ariaLabel={pending.options.title ?? 'Confirmation'}
      closeOnOutsideClick
      className='w-[360px] p-0'
    >
      <div className='flex flex-col gap-3 p-4'>
        {pending.options.title && (
          <span className={DIALOG_TITLE_CLASS}>{pending.options.title}</span>
        )}
        <div className='text-section-label text-app-label-muted'>
          {pending.options.message}
        </div>
        <div className='flex justify-end gap-2 pt-1'>
          <Button variant='ghost' className='px-3' onClick={() => close(false)}>
            {pending.options.cancelLabel ?? 'Cancel'}
          </Button>
          <Button
            variant={pending.options.destructive ? 'destructive' : 'primary'}
            className='px-3'
            onClick={() => close(true)}
          >
            {pending.options.confirmLabel ?? 'Confirm'}
          </Button>
        </div>
      </div>
    </Dialog>
  ) : null;

  return { confirm, element };
}
