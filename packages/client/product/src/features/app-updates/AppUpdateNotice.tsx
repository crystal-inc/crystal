import { notify, type ToastHandle } from '@repo/ui-kit/feedback/notify';
import { useMountEffect } from '@repo/shared/react';
import { getClientHost, type AppUpdatesHost } from '@/platform';
import { whenAppNoticesFree } from '@/shared/app-notices/appNoticeHold';

/**
 * Tells the reader the shell has an update ready, with a button to
 * restart into it. Mounted only inside the product proper, past sign-in and
 * onboarding, so neither of those screens shows it, and held while the tour
 * runs; it goes when the product does (sign-out). Renders nothing itself.
 */
export function AppUpdateNotice() {
  useMountEffect(() => {
    const updates = getClientHost().appUpdates;
    if (!updates) return;
    return presentAppUpdates(updates);
  });
  return null;
}

/** Present `updates` as one toast per new version; returns the teardown. */
export function presentAppUpdates(updates: AppUpdatesHost): () => void {
  let active = true;
  let unsubscribe: (() => void) | null = null;
  let readyVersion: string | null = null;
  let notice: ToastHandle | undefined;
  let restarting = false;
  let cancelWait: (() => void) | null = null;
  // A withdrawn version can return while its previous toast is animating out.
  const restart = (source: ToastHandle): false => {
    if (!active || source !== notice) return false;
    if (!restarting) {
      restarting = true;
      updates
        .restart()
        .catch((error: unknown) => {
          if (!active || source !== notice) return;
          console.warn('[app-updates] restart unavailable', error);
          notify('Couldn’t restart. Close and reopen the app to update.', {
            severity: 'error',
          });
        })
        .finally(() => {
          restarting = false;
        });
    }
    // Keep the notice: a failed restart leaves the update still waiting.
    return false;
  };
  const show = (version: string | null): void => {
    if (!active || version === readyVersion) return;
    readyVersion = version;
    cancelWait?.();
    notice?.dismiss();
    notice = undefined;
    if (version === null) return;
    cancelWait = whenAppNoticesFree(() => {
      const shown: ToastHandle = notify(
        'Restart Crystal to apply the update.',
        {
          durationMs: 0,
          placement: 'app',
          title: 'Update ready',
          dismissible: true,
          dismissText: 'Later',
          onDismiss: () => {
            if (notice === shown) notice = undefined;
          },
          button: {
            text: 'Restart now',
            variant: 'primary',
            action: () => restart(shown),
          },
        },
      );
      notice = shown;
    });
  };
  updates.subscribeReady(show).then(
    (stop) => {
      if (active) unsubscribe = stop;
      else stop();
    },
    (error: unknown) =>
      console.warn('[app-updates] update notice unavailable', error),
  );
  return () => {
    active = false;
    unsubscribe?.();
    cancelWait?.();
    notice?.dismiss();
  };
}
