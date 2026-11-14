import { notify, type ToastHandle } from '@repo/ui-kit/feedback/notify';
import { useMountEffect } from '@repo/shared/react';
import { getClientHost, type AppUpdatesHost } from '@/platform';

/**
 * Tells the reader the shell finished installing an update, with a button to
 * restart into it. Mounted only inside the product proper — past sign-in and
 * onboarding — so neither of those screens shows it; it goes when the product
 * does (sign-out). Renders nothing itself: the notice is a toast.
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
  let shownVersion: string | null = null;
  let notice: ToastHandle | undefined;
  let restarting = false;
  const restart = (): false => {
    if (!restarting) {
      restarting = true;
      updates
        .restart()
        .catch((error: unknown) => {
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
  const show = (version: string): void => {
    if (!active || version === shownVersion) return;
    shownVersion = version;
    notice?.dismiss();
    notice = notify('Update ready. Restart the app to use the new version.', {
      durationMs: 0,
      placement: 'bottom-right',
      dismissible: true,
      button: { text: 'Restart now', variant: 'primary', action: restart },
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
    notice?.dismiss();
  };
}
